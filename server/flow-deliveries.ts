import { verifyActions } from "./flow-github";
import { checkProof } from "./flow-contract";
import { preserveFile } from "./flow-inputs";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { relative } from "node:path";
import { errorText } from "../shared/error-text";
import { inCommitScope, scopePath, type DeliveryCheck, type DeliveryItem, type Receipt, type SubmittedItem } from "../shared/flow";
import { checkedPath, git, repository } from "./git";
import { parseGitHubPullRequest } from "../shared/external-webhook";

export async function resolveCommit(cwd:string,ref:string) {
  if(!/^[a-f\d]{7,64}$/i.test(ref))throw Error("请填写实际的 Git Commit 哈希");
  return (await git(cwd,["rev-parse","--verify",ref+"^{commit}"])).trim();
}
/** Rejects a commit that is a merge, is not on the current branch, or touches a path outside the allowed scope. */
export async function checkCommitScope(cwd:string,hash:string,scope:readonly string[],label="允许路径") {
  const short=hash.slice(0,8);
  const parents=(await git(cwd,["rev-list","--parents","-n","1",hash])).trim().split(/\s+/).length-1;
  if(parents>1)throw Error("提交 "+short+" 是合并提交，请交付实际改动的提交");
  try{await git(cwd,["merge-base","--is-ancestor",hash,"HEAD"]);}
  catch{throw Error("提交 "+short+" 不在当前分支上");}
  // Without rename detection a move lists both the deleted and the added path, so both sides are checked.
  const changed=(await git(cwd,["diff-tree","--no-commit-id","--name-only","-r","-z","--root","--no-renames",hash])).split("\0").filter(Boolean);
  const outside=changed.filter(path=>!inCommitScope(path,scope));
  if(outside.length)throw Error("提交 "+short+" 改动了"+label+"以外的 "+outside.length+" 个文件："+outside.slice(0,20).join("、")
    +(outside.length>20?" 等":"")+"。"+label+"："+scope.join("、"));
}
async function deliveredCommits(cwd:string,value:string,check:Extract<DeliveryCheck,{type:"commit"}>) {
  const scope=check.paths?.length?check.paths.map(scopePath):null,hashes:string[]=[];
  for(const ref of value.split(/[\s,，]+/).filter(Boolean)){
    const hash=await resolveCommit(cwd,ref);
    if(hashes.includes(hash))continue;
    if(scope)await checkCommitScope(cwd,hash,scope);
    hashes.push(hash);
  }
  if(!hashes.length)throw Error("请填写实际的 Git Commit 哈希");
  return hashes;
}
function linkTarget(value:string) {
  const markdown=value.match(/^\[[^\]]*\]\((.+)\)$/s);
  return (markdown?.[1]??value).trim().replace(/^<([^>]+)>$/,"$1");
}
function checkSuffix(path:string,extensions:string[]|undefined) {
  if(!extensions?.length)return;
  const valid=extensions.some(ext=>path.toLowerCase().endsWith("."+ext.trim().replace(/^\*?\./,"").toLowerCase()));
  if(!valid)throw Error("要求的文件后缀为 "+extensions.join("、"));
}
async function inspectFile(base:string,value:string,check:Extract<DeliveryCheck,{type:"file"}>) {
  let name=linkTarget(value);
  if(value.trim().startsWith("[") || value.trim().startsWith("<")) {
    name=name.split("#")[0];
    try{name=decodeURIComponent(name);}catch{/* A literal percent is valid in a filename. */}
  }
  const path=await checkedPath(base,name);
  checkSuffix(name,check.extensions);
  const file=await open(path,"r");
  try{
    const before=await file.stat();
    if(!before.isFile()||!before.size)throw Error("需要一个有内容的文件");
    const hash=createHash("sha256");
    let decoder:TextDecoder|undefined;
    for await(const chunk of file.createReadStream({autoClose:false})){
      hash.update(chunk);
      if(check.text){
        if(!decoder){
          const bom=chunk.subarray(0,2).toString("hex");
          decoder=new TextDecoder(bom==="fffe"?"utf-16le":bom==="feff"?"utf-16be":"utf-8",{fatal:true});
        }
        if(/[\u0000-\u0008\u000e-\u001f]/.test(decoder.decode(chunk,{stream:true})))throw Error("文件内容含二进制控制字符");
      }
    }
    decoder?.decode();
    const after=await file.stat();
    if(after.mtimeMs!==before.mtimeMs||after.size!==before.size)throw Error("文件仍在写入，请完成后再交付");
    return {value:relative(base,path).replaceAll("\\","/"),bytes:before.size,sha256:hash.digest("hex")};
  }finally{await file.close();}
}
function runCheck(base:string,check:Extract<DeliveryCheck,{type:"command"}>,item:DeliveryItem,value:string,visit:number) {
  // The Flow author supplies the executable and argv. The submitted result is data on stdin only.
  return new Promise<void>((resolve,reject)=>{
    const child=execFile(check.program,check.args,{cwd:base,shell:false,windowsHide:true,timeout:30000,maxBuffer:256*1024,encoding:"utf8"},
      (error,out,err)=>{
        if(!error)return resolve();
        const reason=error.killed?"命令超时":(err.trim()||out.trim()||error.message);
        reject(Error(reason.slice(0,1500)));
      });
    child.stdin?.on("error",(error:NodeJS.ErrnoException)=>{if(error.code!=="EPIPE"&&error.code!=="EOF")reject(error);});
    child.stdin?.end(JSON.stringify({itemId:item.id,name:item.name,des:item.des,value,visit})+"\n");
  });
}
export async function collectDeliveries(base:string,items:DeliveryItem[],submitted:SubmittedItem[],visit:number,archive?:string) {
  const values=new Map(submitted.map(v=>[v.itemId,v.value]));
  if(values.size!==submitted.length||submitted.some(v=>!items.some(item=>item.id===v.itemId)))throw Error("提交包含重复或未知的交付项");
  const missing=items.filter(item=>!values.get(item.id)?.trim());
  if(missing.length)throw Error("尚缺必交内容："+missing.map(item=>item.name).join("、"));
  const receipts:Receipt[]=[],commits:{hash:string;cwd:string;visit:number}[]=[];
  let cwd:string|undefined;
  for(const item of items){
    const value=values.get(item.id)!,check=item.check;
    const evidence=submitted.find(s=>s.itemId===item.id)?.evidence;
    let receipt:Receipt={itemId:item.id,visit,value,...(evidence?.length?{evidence}:{})};
    try{
      checkProof(item,value,evidence);
      switch(check?.type) {
        case "file":
          receipt={...receipt,...await inspectFile(base,value,check)};
          if(archive)receipt.source=await preserveFile(archive,base,receipt);
          break;
        case "github-actions":{
          cwd??=await repository(base);
          const head=async()=>(await git(cwd!,["rev-parse","--verify","HEAD"])).trim();
          receipt.value=linkTarget(value);
          receipt.ci=await verifyActions(receipt.value,check,await head());
          if(receipt.ci.sha!==await head())throw Error("工作区提交已变化，请核对新版本 CI");
          break;
        }
        case "github-pr":{
          receipt={...receipt,value:parseGitHubPullRequest(linkTarget(value)).url};
          break;
        }
        case "url":{
          const url=new URL(linkTarget(value));
          if(!["http:","https:"].includes(url.protocol))throw Error("需要 HTTP(S) 文档链接");
          checkSuffix(decodeURIComponent(url.pathname),check.extensions);
          receipt.value=url.href;break;
        }
        case "commit":{
          cwd??=await repository(base);
          const hashes=await deliveredCommits(cwd,value,check);
          for(const hash of hashes)commits.push({hash,cwd,visit});
          receipt.value=hashes.join(", ");break;
        }
        case "command":
          await runCheck(base,check,item,value,visit);break;
      }
    }catch(error){throw Error("「"+item.name+"」校验未通过："+errorText(error));}
    receipts.push(receipt);
  }
  return {receipts,commits};
}
