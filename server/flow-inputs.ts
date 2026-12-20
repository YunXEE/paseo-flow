import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, link, lstat, mkdir, readFile, realpath, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { readNodeGuidance,receiptSchema,type DeliverySource,type Receipt,type Run } from "../shared/flow";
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

export function itemsAt(run:Run,node:Extract<Run["graph"]["nodes"][number],{kind:"agent"}>,visit:number) {
  return run.states[node.id].revisions?.find(change=>change.visit>visit)?.before ?? node.deliverables ?? [];
}

// Only actual incoming edges count. Older ancestors remain available in the journal.
export function inputsFor(run:Run,node:string){
  const state=run.states[node];
  return Object.entries(state.handoff?.direct??{}).sort(([a],[b])=>a.localeCompare(b)).flatMap(([id,visit])=>{
    const source=run.graph.nodes.find(n=>n.id===id);
    if(source?.kind!=="agent")throw Error("找不到上游交付节点");
    const receipts=run.states[id].receipts.filter(r=>r.visit===visit);
    const items=itemsAt(run,source,visit);
    if(receipts.length!==items.length)throw Error("缺少上游交付，请恢复来源");
    const expected=new Map(items.map(i=>[i.id,i]));
    return receipts.map(receipt=>{
      const item=expected.get(receipt.itemId);
      if(!item)throw Error("上游交付清单与本轮任务不符");
      expected.delete(item.id);
      const key=createHash("sha256").update(JSON.stringify([run.id,node,state.visit,id,visit,receiptSchema.parse(receipt)])).digest("hex");
      return {key,source,item,receipt};
    });
  });
}

// Translate only the retired tool instruction at delivery time. Never edit the saved graph.
export function inputPrompt(text:string) {
  return text.replace(/flow_read_inputs\s*逐页读完所有直接交付/g,
    "flow_read_inputs 一次查询直接上游清单，按任务要求核对原件");
}
export function inputGuidance(node:Parameters<typeof readNodeGuidance>[0]) {
  const {constraints,encouragements}=readNodeGuidance(node);
  const convert=(item:typeof constraints[number])=>item.kind==="text"?{...item,value:inputPrompt(item.value)}:item;
  return {constraints:constraints.map(convert),encouragements:encouragements.map(convert)};
}

export async function verifyCopy(path:string,sha:string,bytes:number) {
  const info=await lstat(path);
  if(!info.isFile()||info.size!==bytes)throw Error("上游原件长度与回执不符");
  const hash=createHash("sha256");
  for await(const chunk of createReadStream(path))hash.update(chunk);
  if(hash.digest("hex")!==sha)throw Error("上游原件 SHA-256 与回执不符");
}

async function exportBlob(base:string,ref:Extract<DeliverySource,{kind:"git"}>,path:string) {
  const root=await repository(base);
  if(!/^[a-f0-9]{40,64}$/.test(ref.blob) ||
    (await git(root,["--no-replace-objects","rev-parse","--verify",ref.commit+":"+ref.path])).trim()!==ref.blob)
    throw Error("找不到原始版本，请恢复 Git 对象");
  const child=spawn("git",["--no-replace-objects","cat-file","blob",ref.blob],{cwd:root,windowsHide:true,stdio:["ignore","pipe","ignore"]});
  const exit=new Promise<void>((resolve,reject)=>child.once("error",reject)
    .once("close",code=>code===0?resolve():reject(Error("读取 Git 交付物失败"))));
  try {await Promise.all([exit,pipeline(child.stdout,createWriteStream(path,{flags:"wx",mode:0o600}))]);}
  catch(e){child.kill();throw e;}
}

// Return a separate, verified file for native tools. Never hand out the archive or a mutable checkout.
export async function materializeInput(directory:string,base:string,r:Receipt) {
  const {source:ref,sha256,bytes}=r;
  if(!ref||ref.kind==="lfs")throw Error("没有可供读取的交付原件");
  if(!sha256||!/^[a-f0-9]{64}$/.test(sha256)||bytes===undefined||bytes<0||!Number.isSafeInteger(bytes)||
    (ref.kind==="snapshot"&&ref.sha!==sha256))throw Error("上游文件回执无效");
  const folder=join(directory,"inputs"),path=join(folder,sha256);
  const result={path,sha256,bytes,name:r.value};
  try {await verifyCopy(path,sha256,bytes);await chmod(path,0o400);return result;}
  catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
  await mkdir(folder,{recursive:true,mode:0o700});
  const temp=join(folder,randomUUID()+".tmp");
  try {
    if(ref.kind==="git")await exportBlob(base,ref,temp);
    else await pipeline(createReadStream(join(directory,ref.sha)),createWriteStream(temp,{flags:"wx",mode:0o600}));
    await verifyCopy(temp,sha256,bytes);
    await chmod(temp,0o400);
    try {await link(temp,path);}
    catch(e){
      if((e as NodeJS.ErrnoException).code!=="EEXIST")throw e;
      await verifyCopy(path,sha256,bytes);
    }
  } finally {await rm(temp,{force:true});}
  await chmod(path,0o400);
  return result;
}
