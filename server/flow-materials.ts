import { createReadStream } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { basename } from "node:path";
import { z } from "zod";
import { runsHere, type Receipt, type Run, type WorkNode } from "../shared/flow";
import { materialFilter, materialRef, type DeliveryQuery, type FileSelection, type Material, type MaterialFile, type SearchResult } from "../shared/flow-exchange";
import { itemsAt, materializeInput } from "./flow-inputs";
import type { FlowRuntime } from "./flow-runtime";

// This reference is a locator, never a capability. Compare against the source's delivered manifest on every request.
const locator=z.tuple([z.string(),z.string(),z.string(),z.number().int().positive(),z.string(),z.string().regex(/^[a-f0-9]{64}$/),z.number().int().nonnegative()]);
export function decodeReference(fileRef:string) {
  try {
    const raw=Buffer.from(materialRef.parse(fileRef).slice(4),"base64url").toString("utf8");
    const [host,run,node,visit,itemId,sha256,bytes]=locator.parse(JSON.parse(raw));
    return {host,run,...materialFilter.parse({node,visit,itemId}),sha256,bytes};
  } catch { throw Error("无效的交付文件引用"); }
}

function reference(host:string,run:string,node:string,visit:number,item:string,sha256:string,bytes:number,name:string,mime?:string):MaterialFile {
  const raw=JSON.stringify([host,run,node,visit,item,sha256,bytes]);
  return {fileRef:"fm1."+Buffer.from(raw).toString("base64url"),sha256,bytes,name:basename(name),mime};
}

export function receiptFile(host:string,run:string,node:string,r:Receipt,mime?:string) {
  if (!r.source || r.source.kind==="lfs" || !r.sha256 || r.bytes===undefined) return;
  return reference(host,run,node,r.visit,r.itemId,r.sha256,r.bytes,r.value,mime);
}

export function materialFiles(record:Material) {
  return [...record.items.flatMap(i=>i.file?[{itemId:i.itemId,file:i.file}]:[]),
    ...record.attachments.map(file=>({itemId:file.itemId,file}))];
}

export function selectRecords(list:Material[],filter:DeliveryQuery):Material[] {
  return list.flatMap(record=>{
    if (filter.host && filter.host!==record.host || filter.run && filter.run!==record.run || filter.node && filter.node!==record.node ||
      filter.visit && filter.visit!==record.visit || filter.round && filter.round!==record.round) return [];
    if (!filter.itemId) return [record];
    const items=record.items.filter(item=>item.itemId===filter.itemId);
    const attachments=record.attachments.filter(item=>item.itemId===filter.itemId);
    return items.length||attachments.length ? [{...record,items,attachments}] : [];
  });
}

// Only a completion by the engine releases a visit. A blocked attempt may itself contain attachments.
// Never iterate pending/returned submissions, or infer a completion merely from the existence of a file.
export function delivered(run:Run,self:string,filter:DeliveryQuery={}):Material[] {
  const finished=new Map<string,Map<number,{summary:string;at:string}>>();
  for (const m of run.messages) {
    if (!m.node || !m.visit || m.actor!=="system" || !m.text.startsWith("已交付 · ") || m.author) continue;
    const list=finished.get(m.node)??new Map();
    list.set(m.visit,{summary:m.text.slice("已交付 · ".length),at:m.at});
    finished.set(m.node,list);
  }
  const entries:Material[]=[];
  for (const node of run.graph.nodes) {
    if (node.kind!=="agent" || !runsHere(run,node) || filter.node && filter.node!==node.id) continue;
    const s=run.states[node.id],visits=finished.get(node.id)??new Map();
    if (s.phase==="done" && s.visit && !visits.has(s.visit)) visits.set(s.visit,{summary:s.result,at:run.ended??run.started});
    for (const [visit,metadata] of visits) {
      if (filter.visit && filter.visit!==visit) continue;
      const receipts=s.receipts.filter(r=>r.visit===visit);
      const artifacts=s.artifacts.filter(a=>a.visit===visit);
      const definitions=itemsAt(run,node,visit);
      const requirementsVersion=s.revisions?.find(change=>change.visit>visit)?.version??s.requirementsVersion??1;
      entries.push({host:self,run:run.id,node:node.id,name:node.name,visit,round:s.rounds?.find(r=>r.visit===visit)?.round,
        requirementsVersion,...metadata,commits:s.commits.filter(c=>c.visit===visit).map(c=>c.hash),
        items:receipts.map(receipt=>{
          const item=definitions.find(i=>i.id===receipt.itemId);
          const artifact=artifacts.find(a=>a.sha===receipt.sha256 && a.path===receipt.value);
          const file=receiptFile(self,run.id,node.id,receipt,artifact?.mime);
          const kind=receipt.source?.kind??item?.check?.type??"text";
          return {itemId:receipt.itemId,name:item?.name??receipt.itemId,kind,receipt,file,
            reviewed:!!s.approvals?.some(a=>a.visit===visit && a.items.includes(receipt.itemId)),
            unavailable:kind==="lfs"?"仅有 LFS 指针":!file && item?.check?.type==="file"?"缺少原件":undefined};
        }),
        attachments:artifacts.flatMap((a,index)=>{
          if (receipts.some(r=>r.sha256===a.sha && r.value===a.path)) return [];
          const itemId="attachment:"+index;
          return [{itemId,...reference(self,run.id,node.id,visit,itemId,a.sha,a.bytes,a.name,a.mime)}];
        }),
      });
    }
  }
  return selectRecords(entries,filter);
}

export function locateFile(entries:Material[],fileRef:string) {
  for (const record of entries) {
    const found=materialFiles(record).find(({file})=>file.fileRef===fileRef);
    if (found) return {record,...found};
  }
  throw Error("未授权或找不到该版本的已交付原件");
}

export type Verified = {path:string;name:string;bytes:number;sha256:string};
export async function localFile(runtime:FlowRuntime,run:Run,record:Material,itemId:string,file:MaterialFile):Promise<Verified> {
  const node=run.graph.nodes.find((n):n is WorkNode=>n.id===record.node && n.kind==="agent");
  if (!node || record.run!==run.id || !runsHere(run,node)) throw Error("该主机没有此原件");
  const receipt=record.items.find(i=>i.itemId===itemId)?.receipt ??
    {itemId,visit:record.visit,value:file.name,source:{kind:"snapshot" as const,sha:file.sha256},sha256:file.sha256,bytes:file.bytes};
  const base=receipt.source?.kind==="git"?await runtime.nodeRoot(run,node):"";
  return materializeInput(runtime.store.evidenceDirectory,base,receipt);
}

export const transferBytes=192*1024;
export async function chunkOf(file:Verified,offset:number) {
  if (offset<0 || offset>file.bytes || !Number.isSafeInteger(offset)) throw Error("无效的原件读取位置");
  const handle=await open(file.path,"r");
  try {
    const buffer=Buffer.alloc(Math.min(transferBytes,file.bytes-offset));
    if ((await handle.read(buffer,0,buffer.length,offset)).bytesRead!==buffer.length) throw Error("原件内容不完整");
    return {chunk:buffer.toString("base64"),next:offset+buffer.length,total:file.bytes};
  } finally { await handle.close(); }
}

export async function selectFile(file:Verified,{startLine,endLine,jsonField}:FileSelection) {
  if (jsonField!==undefined) {
    if (startLine || endLine) throw Error("请选择行范围或 JSON 字段");
    if (file.bytes>64*1024*1024) throw Error("JSON 过大，请读取完整只读副本并用脚本提取字段");
    const parts=jsonField.startsWith("/")?jsonField.slice(1).split("/").map(k=>k.replaceAll("~1","/").replaceAll("~0","~")):jsonField.split(".");
    let json:unknown;
    try { json=JSON.parse((await readFile(file.path,"utf8")).replace(/^\uFEFF/,"")); }
    catch { throw Error("原件不是有效的 JSON"); }
    for (const part of parts) {
      if (!json || typeof json!=="object" || !Object.hasOwn(json,part) || ["prototype","__proto__","constructor"].includes(part))
        throw Error("指定的 JSON 字段不存在");
      json=(json as Record<string,unknown>)[part];
    }
    if (JSON.stringify(json).length>1024*1024) throw Error("字段过大，请读取完整只读副本");
    return {jsonField,value:json};
  }
  if (!startLine && !endLine) return {};
  const begin=startLine??1,end=endLine??begin;
  if (end<begin) throw Error("结束行不能早于起始行");
  const stream=createReadStream(file.path,{encoding:"utf8"});
  const lines:string[]=[];
  let current=0,size=0;
  try {
    for await (const text of createInterface({input:stream,crlfDelay:Infinity})) {
      if (++current<begin) continue;
      if ((size+=text.length+1)>1024*1024) throw Error("选取的内容过大，请缩小行范围或读取完整只读副本");
      lines.push(text);
      if (current>=end) break;
    }
  } finally { stream.destroy(); }
  return {startLine:begin,endLine:begin+lines.length-1,text:lines.join("\n")};
}

export async function searchMaterials(list:Material[],keyword:string,
  openFile:(record:Material,itemId:string,file:MaterialFile)=>Promise<Verified>):Promise<SearchResult> {
  const result:SearchResult={matches:[],unavailable:[],truncated:false};
  const needle=keyword.toLowerCase();
  if (!needle) throw Error("请填写搜索关键词");
  for (const record of list) {
    const {host,run,node,visit,round}=record,identity={host,run,node,visit,round};
    function scan(text:string,field:string,itemId?:string,fileRef?:string,firstLine=1) {
      let line=firstLine;
      for (const part of text.split(/\r?\n/)) {
        const lower=part.toLowerCase();
        for (let index=lower.indexOf(needle);index!==-1;index=lower.indexOf(needle,index+needle.length)) {
          if (result.matches.length>=200) { result.truncated=true; return; }
          result.matches.push({...identity,itemId,fileRef,field,line,column:[...part.slice(0,index)].length+1,
            snippet:part.slice(Math.max(0,index-72),index+needle.length+96)});
        }
        line++;
      }
    }
    scan(record.summary,"summary");
    for (const hash of record.commits) scan(hash,"commit");
    for (const {receipt,name,itemId,file,unavailable} of record.items) {
      scan(name,"item",itemId,file?.fileRef);
      scan(receipt.value,"value",itemId,file?.fileRef);
      for (const fact of receipt.evidence??[]) scan(fact,"evidence",itemId,file?.fileRef);
      if (unavailable) result.unavailable.push({...identity,itemId,reason:unavailable});
    }
    for (const {file,itemId} of materialFiles(record)) {
      if (result.truncated) break;
      if (file.mime?.match(/^(image|video|audio)\//)) continue;
      try {
        const verified=await openFile(record,itemId,file);
        const stream=createReadStream(verified.path,{encoding:"utf8"});
        try {
          let line=0;
          for await (const part of createInterface({input:stream,crlfDelay:Infinity})) {
            if (part.includes("\0")) break;
            scan(part,"file",itemId,file.fileRef,++line);
            if (result.truncated) break;
          }
        } finally { stream.destroy(); }
      } catch { result.unavailable.push({...identity,itemId,reason:"原件不可用或校验失败"}); }
    }
    if (result.truncated) break;
  }
  return result;
}
