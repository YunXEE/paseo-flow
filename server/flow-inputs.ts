import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { link, mkdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { receiptSchema,type DeliverySource,type Receipt,type Run } from "../shared/flow";
import { blobInfo, checkedPath, git, inGitWorkTree, pointer, repository } from "./git";

export async function preserveFile(directory:string,base:string,r:Receipt):Promise<DeliverySource> {
  const file=await checkedPath(base,r.value);
  const inline=r.bytes!<1024 ? pointer(await readFile(file,"utf8")) : null;
  if(inline?.oid)return {kind:"lfs",oid:inline.oid,size:inline.bytes,path:r.value};
  if(await inGitWorkTree(base)){
    // Git expands /var aliases and Windows short names. Resolve both paths before computing a pathspec.
    const root=await realpath(await repository(base));
    const path=relative(root,await realpath(file)).replaceAll("\\","/");
    const commit=(await git(root,["rev-parse","--verify","HEAD"]).catch(()=>"")).trim();
    const info=commit ? await blobInfo(root,commit,path) : null;
    if(info?.lfs && info.oid===r.sha256 && info.bytes===r.bytes)
      return {kind:"lfs",oid:info.oid!,size:info.bytes,commit,path};
    const attrs=await git(root,["check-attr","-z","filter","--",path]);
    if(info?.lfs || attrs.split("\0")[2]==="lfs")throw Error("LFS 文件与已提交指针不匹配，请先补齐指针");
    if(info && info.bytes===r.bytes){
      const blob=(await git(root,["rev-parse","--verify",commit+":"+path])).trim();
      if(blob===(await git(root,["hash-object","--no-filters","--",path])).trim())
        return {kind:"git",commit,path,blob};
    }
  }
  await mkdir(directory,{recursive:true});
  const sha=r.sha256!,temporary=join(directory,randomUUID()+".tmp");
  const hash=createHash("sha256");
  try {
    const source=createReadStream(file);
    source.on("data",b=>{hash.update(b);});
    await pipeline(source,createWriteStream(temporary,{flags:"wx"}));
    if(hash.digest("hex")!==sha)throw Error("交付文件在保存时发生修改，请重试");
    try{await link(temporary,join(directory,sha));}
    catch(e){if((e as NodeJS.ErrnoException).code!=="EEXIST")throw e;}
  } finally {await rm(temporary,{force:true});}
  return {kind:"snapshot",sha};
}

// Only actual incoming edges count. Older ancestors remain available in the journal.
export function inputsFor(run:Run,node:string){
  const state=run.states[node];
  return Object.entries(state.handoff?.direct??{}).sort(([a],[b])=>a.localeCompare(b)).flatMap(([id,visit])=>{
    const source=run.graph.nodes.find(n=>n.id===id);
    if(source?.kind!=="agent")throw Error("找不到上游交付节点");
    const receipts=run.states[id].receipts.filter(r=>r.visit===visit);
    if(receipts.length!==(source.deliverables?.length??0))throw Error("缺少上游交付，请恢复来源");
    return receipts.map(receipt=>{
      const item=source.deliverables?.find(i=>i.id===receipt.itemId);
      const key=createHash("sha256").update(JSON.stringify([node,state.visit,id,visit,receiptSchema.parse(receipt)])).digest("hex");
      return {key,node:id,name:source.name,item:item?.name,receipt};
    });
  });
}
export function requireInputs(run:Run,node:string){
  const missing=inputsFor(run,node).filter(i=>run.states[node].inputReads?.[i.key]!=="done");
  if(missing.length)throw Error("尚未读取直接上游交付，请调用 flow_read_inputs 直到 more=false · "+missing.map(i=>i.name+" / "+i.item).join("、"));
}
const page=12*1024;
export async function readInputContent(directory:string,base:string,r:Receipt,offset:number){
  const ref=r.source;
  if(!ref || ref.kind==="lfs")return {next:"done"};
  const total=r.bytes!;
  if(!Number.isSafeInteger(offset)||offset<0||offset>=total)throw Error("无效的取阅位置");
  const end=Math.min(total,offset+page);
  const bytes:Buffer[]=[];
  if(ref.kind==="snapshot"){
    const file=join(directory,ref.sha);
    if((await stat(file)).size!==total)throw Error("交付快照不完整");
    for await(const part of createReadStream(file,{start:offset,end:end-1}))bytes.push(part);
  }else{
    const root=await repository(base);
    if((await git(root,["rev-parse","--verify",ref.commit+":"+ref.path])).trim()!==ref.blob)
      throw Error("找不到原始版本，请恢复 Git 对象");
    const child=spawn("git",["--no-replace-objects","cat-file","blob",ref.blob],{cwd:root,windowsHide:true,stdio:["ignore","pipe","ignore"]});
    const exit=new Promise<number|null>((resolve,reject)=>child.once("error",reject).once("close",resolve));
    let pos=0;
    for await(const chunk of child.stdout){
      if(pos+chunk.length>offset && pos<end)bytes.push(chunk.subarray(Math.max(0,offset-pos),end-pos));
      pos+=chunk.length;
    }
    if(await exit!==0||pos!==total)throw Error("读取 Git 交付物失败");
  }
  const data=Buffer.concat(bytes);
  if(data.length!==end-offset)throw Error("读取交付物失败");
  const text=data.toString("utf8");
  const binary=text.includes("\u0000") || !Buffer.from(text).equals(data);
  return {offset,encoding:binary?"base64":"utf8",content:binary?data.toString("base64"):text,next:end===total?"done":String(end)};
}
