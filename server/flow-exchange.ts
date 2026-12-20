import { lstat } from "node:fs/promises";
import type { Run } from "../shared/flow";
import { inlinePreview, packageLabel, type Answer, type DeliveryQuery, type Envelope, type ExchangeResult, type Grant, type Material, type MaterialFile,
  type Publication, type ReadFileQuery, type SearchQuery, type SearchResult } from "../shared/flow-exchange";
import { denied, ExchangeAccess, unavailable } from "./flow-exchange-access";
import { ExchangeChannel, Offline } from "./flow-exchange-channel";
import { chunkOf, decodeReference, delivered, localFile, locateFile, receiptFile, searchMaterials, selectFile, selectRecords, type Verified } from "./flow-materials";
import { inputsFor } from "./flow-inputs";
import type { FlowRuntime } from "./flow-runtime";
import { FlowTransfer } from "./flow-transfer";

type Source={host:string;run:string;grant?:Grant;local?:Run};
type Part={records:Material[];cached:boolean};
const emptySearch=():SearchResult=>({matches:[],unavailable:[],truncated:false});
const label=(g:Grant)=>packageLabel.strip().parse(g);

export class FlowExchange {
  readonly access:ExchangeAccess;
  readonly channel:ExchangeChannel;
  readonly transfer:FlowTransfer;
  private readonly opening=new Map<string,Promise<Verified>>();
  private readonly sending=new Map<string,{file:Verified;ctime:number}>();
  constructor(private readonly runtime:FlowRuntime,timeoutMs?:number) {
    this.access=new ExchangeAccess(runtime.store);
    this.channel=new ExchangeChannel(this.access,timeoutMs);
    this.transfer=new FlowTransfer(runtime.store.evidenceDirectory,this.access,this.channel);
  }
  dispose(){this.channel.dispose();this.sending.clear();}
  clear() {
    this.access.clear();
    this.sending.clear();
    this.channel.notify(true);
  }
  async publish(to:string) {return this.access.publish(await this.runtime.host(),to);}
  async share(id:string,to:string,enabled:boolean) {
    const self=await this.runtime.host();
    if (enabled && !this.channel.connected(to)) throw Error("请先在同一客户端连接接收主机");
    const changed=this.access.share(self,id,to,enabled);
    if (changed) this.channel.notify(true);
    return changed;
  }
  async receive(packet:Publication) {
    const self=await this.runtime.host();
    const changed=this.access.receive(self,packet);
    this.channel.touch(packet.host);
    if (changed) this.channel.reconcile(self);
    if (this.access.downloads.length)
      void this.transfer.resume(self,packet.host).catch(()=>{/* retry on the next valid announcement */});
    return changed;
  }
  async catalog() {return this.access.catalog(await this.runtime.host(),this.channel.connected);}

  private original(run:Run,record:Material,itemId:string,file:MaterialFile) {
    const existing=this.opening.get(file.fileRef);
    if (existing) return existing;
    const task=localFile(this.runtime,run,record,itemId,file).finally(()=>this.opening.delete(file.fileRef));
    this.opening.set(file.fileRef,task);
    return task;
  }
  private async forTransfer(run:Run,record:Material,itemId:string,file:MaterialFile,offset:number) {
    const cached=this.sending.get(file.fileRef);
    if (offset && cached) {
      const info=await lstat(cached.file.path);
      if (info.isFile() && info.size===file.bytes && info.ctimeMs===cached.ctime) return cached.file;
    }
    const verified=await this.original(run,record,itemId,file);
    if (this.sending.size>=64) this.sending.delete(this.sending.keys().next().value!);
    this.sending.set(file.fileRef,{file:verified,ctime:(await lstat(verified.path)).ctimeMs});
    return verified;
  }

  /** Never send paths into the source workspace, raw settings, arbitrary snapshots or unapproved submissions. */
  async serve({id,from,to,run,op,token}:Envelope):Promise<Answer> {
    const self=await this.runtime.host();
    const respond=(result:ExchangeResult)=>({id,from:self,to:from,result});
    if (to!==self || from===self) return respond({type:"error",reason:"denied"});
    const authorize=()=>this.access.authorize(self,from,run,token);
    try {
      const local=authorize();
      let result:ExchangeResult;
      if (op.type==="chunk") {
        const locator=decodeReference(op.fileRef);
        if (locator.host!==self || locator.run!==run) return respond({type:"error",reason:"denied"});
        const {record,itemId,file}=locateFile(delivered(local,self,locator),op.fileRef);
        const verified=await this.forTransfer(local,record,itemId,file,op.offset);
        const {chunk,total}=await chunkOf(verified,op.offset);
        result={type:"chunk",fileRef:file.fileRef,offset:op.offset,chunk,total};
      } else {
        const records=delivered(local,self,op.filter);
        result=op.type==="manifest"?{type:"manifest",records}:
          {type:"search",...await searchMaterials(records,op.keyword,(...args)=>this.original(local,...args))};
      }
      authorize();
      return respond(result);
    } catch (error) {return respond({type:"error",reason:error instanceof Error && error.message===denied ? "denied" : "unavailable"});}
  }
  private async sources(scope:Run|undefined,query:DeliveryQuery):Promise<Source[]> {
    const self=await this.runtime.host(),id=query.run??scope?.id;
    if (!id) throw Error("请选择一次运行");
    const hosts:Source[]=[];
    const local=scope ? (id===scope.id ? scope : undefined) : this.runtime.store.current.runs.find(r=>r.id===id);
    if (local && (!query.host || query.host===self)) hosts.push({host:self,run:id,local});
    const grants=this.access.grants(self,scope).filter(g=>g.run===id);
    const others=new Set([...(local?.replica?.hosts??[]),...grants.map(g=>g.host)]);
    for (const other of others) {
      if (other===self || query.host && query.host!==other) continue;
      if (query.node && local?.replica && local.replica.owners[query.node] && local.replica.owners[query.node]!==other) continue;
      hosts.push({host:other,run:id,grant:grants.find(g=>g.host===other)});
    }
    if (!hosts.length) throw Error(denied);
    return hosts;
  }
  private async records(s:Source,query:DeliveryQuery):Promise<Part> {
    if (s.local) return {records:delivered(s.local,s.host,query),cached:false};
    if (!s.grant) throw new Offline();
    const {records,cached}=await this.transfer.manifest(s.grant);
    return {records:selectRecords(records,query),cached};
  }
  async history(scope:Run,query:DeliveryQuery) {
    const sources=await this.sources(scope,query);
    const missingHosts:string[]=[],cachedHosts:string[]=[];
    const parts=await Promise.all(sources.map(async source=>{
      try {
        const {records,cached}=await this.records(source,query);
        if (cached) cachedHosts.push(source.host);
        return records;
      } catch(error) {
        if (!(error instanceof Offline)) throw error;
        missingHosts.push(source.host);
        return [];
      }
    }));
    const shared=this.access.grants(await this.runtime.host(),scope).filter(g=>!g.home).map(label);
    return {records:parts.flat(),missingHosts,cachedHosts,shared,...((missingHosts.length || cachedHosts.length)?{notice:unavailable}:{})};
  }
  private async searchOne(s:Source,query:DeliveryQuery,keyword:string):Promise<SearchResult & {offline?:boolean}> {
    const {host,run,...filter}=query;
    if (s.local) return searchMaterials(delivered(s.local,s.host,filter),keyword,(...args)=>this.original(s.local!,...args));
    const g=s.grant;
    if (!g) return {...emptySearch(),offline:true};
    try {return await this.channel.send(g,{type:"search",filter,keyword});}
    catch (error) {
      if (!(error instanceof Offline)) throw error;
      let part:Part;
      try {part=await this.records(s,query);}
      catch (err) {if (err instanceof Offline) return {...emptySearch(),offline:true};throw err;}
      const result=await searchMaterials(part.records,keyword,(_record,_item,file)=>this.transfer.cached(g,file));
      this.access.require(g);
      return {...result,offline:true};
    }
  }
  async search(scope:Run,current:string,query:SearchQuery) {
    const {keyword,scope:mode,...filter}=query;
    const direct=mode==="inputs" || !mode && !filter.run && !filter.node && !filter.visit && !filter.round && !filter.itemId;
    const targets=direct ? Object.entries(scope.states[current].handoff?.direct??{}).flatMap(([node,visit])=>{
      if (filter.node && filter.node!==node || filter.visit && filter.visit!==visit || filter.run && filter.run!==scope.id) return [];
      const host=scope.replica?.owners[node];
      if (host && filter.host && filter.host!==host) return [];
      return [{...filter,node,visit,host:host??filter.host,run:scope.id}];
    }) : [filter];
    const result=emptySearch(),missing=new Set<string>();
    for (const target of targets) {
      const sources=await this.sources(scope,target);
      const parts=await Promise.all(sources.map(async s=>({s,result:await this.searchOne(s,target,keyword)})));
      for (const {s,result:part} of parts) {
        if (part.offline) missing.add(s.host);
        result.matches.push(...part.matches);
        result.unavailable.push(...part.unavailable);
        result.truncated ||= part.truncated;
      }
    }
    return {...result,missingHosts:[...missing],...(missing.size?{notice:unavailable}:{})};
  }

  async inputs(scope:Run,current:string,root:string,visit:number,key?:string) {
    const result=await this.runtime.readInputs(root,visit,key);
    const self=await this.runtime.host(),entries=inputsFor(scope,current);
    return {...result,inputs:result.inputs.map(input=>{
      const {source,receipt}=entries.find(i=>i.key===input.key)!;
      const host=scope.replica?.owners[source.id]??source.remote?.hostId??self;
      const state=scope.states[source.id];
      const file=receiptFile(host,scope.id,source.id,receipt);
      const completed=scope.messages.find(m=>m.node===source.id && m.visit===receipt.visit && m.actor==="system" && m.text.startsWith("已交付 · "));
      return {...input,host,round:state.rounds?.find(r=>r.visit===receipt.visit)?.round,
        summary:completed?.text.slice("已交付 · ".length)??(state.visit===receipt.visit?state.result:undefined),
        fileRef:file?.fileRef,unavailable:file ? undefined : input.unavailable,
        ...(host!==self && {relayAvailable:this.channel.connected(host)})};
    })};
  }
  private async fetch(scope:Run|undefined,fileRef:string,preview=false) {
    const ref=decodeReference(fileRef);
    const [source]=await this.sources(scope,ref);
    const {records,cached}=await this.records(source,ref);
    const {record,itemId,file}=locateFile(records,fileRef);
    if (preview && !inlinePreview(file)) throw Error("此格式没有内置预览");
    const verified=source.local ? {...await this.original(source.local,record,itemId,file),cached:false} :
      await this.transfer.file(source.grant!,file);
    return {verified,source:{host:record.host,run:record.run,node:record.node,visit:record.visit,round:record.round,itemId,
      requirementsVersion:record.requirementsVersion,at:record.at},offline:cached,grant:source.grant};
  }
  async read(scope:Run,current:string,root:string,query:ReadFileQuery) {
    let {fileRef}=query;
    if (/^[a-f0-9]{64}$/.test(fileRef)) {
      const direct=await this.inputs(scope,current,root,query.visit??scope.states[current].visit,fileRef);
      const input=direct.inputs[0];
      if (!input?.fileRef) throw Error(input?.unavailable??"无可用原件");
      fileRef=input.fileRef;
    }
    const {verified,source,offline,grant}=await this.fetch(scope,fileRef);
    const selection=await selectFile(verified,query);
    if (grant) this.access.require(grant);
    return {fileRef,...verified,...source,offline,...selection,...(offline?{notice:unavailable}:{})};
  }
  async browse(host:string,run:string,keyword?:string) {
    const [source]=await this.sources(undefined,{host,run});
    const part=await this.records(source,{host,run});
    const {matches,unavailable,truncated}=keyword?await this.searchOne(source,{host,run},keyword):emptySearch();
    return {...part,matches,unavailable,truncated};
  }
  async preview(fileRef:string,offset:number) {
    const {verified,grant}=await this.fetch(undefined,fileRef,true);
    const part=await chunkOf(verified,offset);
    if (grant) this.access.require(grant);
    return {...part,cached:verified.cached};
  }
}
