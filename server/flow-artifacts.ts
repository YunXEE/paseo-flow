import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative } from "node:path";
import { checkedPath } from "./git";
import type { Artifact } from "../shared/flow";
const media:Record<string,string>={".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".gif":"image/gif",".webp":"image/webp",
  ".html":"text/html",".htm":"text/html",".md":"text/markdown",".markdown":"text/markdown",".txt":"text/plain",".mp4":"video/mp4",".webm":"video/webm"};
const previewLimit=32*1024*1024;
export function canPreview(name:string,bytes:number){return !!media[extname(name).toLowerCase()]&&bytes<=previewLimit;}
export async function captureArtifact(directory:string,base:string,name:string,visit:number):Promise<Artifact> {
  const mime=media[extname(name).toLowerCase()];
  if(!mime)throw Error("此格式没有内置预览");
  const repo=await realpath(base);
  const path=await checkedPath(repo,name),rel=relative(repo,path).replaceAll("\\","/");
  if(!rel || isAbsolute(name) || rel.startsWith("../"))throw Error("请使用 Workspace 内的相对路径");
  const file=await open(path,"r");let contents:Buffer;
  try{
    const stat=await file.stat();if(!stat.isFile()||stat.size>previewLimit)throw Error("单个 Flow 预览最多 32 MiB");
    contents=await file.readFile();
  }finally{await file.close();}
  const sha=createHash("sha256").update(contents).digest("hex");
  await mkdir(directory,{recursive:true});
  const temporary=join(directory,randomUUID()+".tmp");
  try{await writeFile(temporary,contents);await rename(temporary,join(directory,sha));}
  finally{await rm(temporary,{force:true});}
  return {sha,name:basename(path),path:rel,mime,bytes:contents.length,visit};
}
export async function readArtifact(directory:string,a:Artifact,offset:number){
  if(!/^[0-9a-f]{64}$/.test(a.sha)||offset<0||offset>a.bytes)throw Error("无效的预览请求");
  const f=await open(join(directory,a.sha),"r");
  try{
    const size=Math.min(192*1024,a.bytes-offset),buf=Buffer.alloc(size);
    const {bytesRead}=await f.read(buf,0,size,offset);
    if(bytesRead!==size)throw Error("预览文件读取不完整");
    return {chunk:buf.toString("base64"),next:offset+bytesRead,total:a.bytes};
  }finally{await f.close();}
}
