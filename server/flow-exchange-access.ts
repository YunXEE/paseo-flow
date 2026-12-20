import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { Run } from "../shared/flow";
import { grantSchema, materialRef, packageLabel, publicationSchema, type Grant, type Publication } from "../shared/flow-exchange";
import type { FlowStore } from "./flow-store";

const ledgerSchema=z.object({
  version:z.literal(1),generation:z.number().int().nonnegative(),
  issued:z.array(grantSchema),received:z.array(publicationSchema),
  downloads:z.array(z.object({token:z.string().uuid(),fileRef:materialRef})),
});
type Ledger=z.infer<typeof ledgerSchema>;
export const denied="没有权限读取这台主机的这次交付";
export const unavailable="来源主机暂不可用。请在同一个 Paseo 客户端连接两台主机，再重试。";

/** Grants live only in the daemon and the authenticated operator bridge, separately from replicated runs. */
export class ExchangeAccess {
  private readonly path:string;
  private saved?:Ledger;
  constructor(private readonly store:FlowStore) {
    this.path=join(dirname(store.evidenceDirectory),"exchange.json");
  }
  private get current():Ledger {
    return this.saved??=existsSync(this.path) ? ledgerSchema.parse(JSON.parse(readFileSync(this.path,"utf8"))) :
      {version:1,generation:0,issued:[],received:[],downloads:[]};
  }
  private write(patch:Partial<Ledger>) {
    const changed={...this.current,...patch};
    mkdirSync(dirname(this.path),{recursive:true,mode:0o700});
    const temp=this.path+"."+randomUUID()+".tmp";
    writeFileSync(temp,JSON.stringify(changed),{flag:"wx",mode:0o600});
    renameSync(temp,this.path);
    this.saved=changed;
  }
  private issue(issued:Grant[]) {
    this.write({issued,generation:Math.max(Date.now(),this.current.generation+1)});
  }
  clear() {
    if (!this.saved && !existsSync(this.path)) return;
    this.write({issued:[],downloads:[],generation:Math.max(Date.now(),this.current.generation+1)});
  }
  private grant(host:string,to:string,run:Run):Grant {
    return {host,to,run:run.id,token:randomUUID(),home:run.replica?.home,name:run.graph.name,started:run.started};
  }
  share(self:string,id:string,to:string,enabled:boolean) {
    if (self===to) throw Error("请选择其他主机");
    const r=this.store.run(id);
    if (r.replica || r.remoteSource || r.graph.nodes.some(n=>n.kind==="agent" && n.remote))
      throw Error("仅本机独立运行可单独共享");
    const other=this.current.issued.filter(g=>g.host!==self || g.to!==to || g.run!==id);
    if (enabled===(other.length!==this.current.issued.length)) return false;
    this.issue(enabled?[...other,this.grant(self,to,r)]:other);
    return true;
  }
  private exists(g:Grant) {
    const r=this.store.current.runs.find(r=>r.id===g.run && r.started===g.started);
    return !!r && !r.remoteSource && (g.home ? r.replica?.home===g.home && r.replica.self===g.host && r.replica.hosts.includes(g.to)
      : !r.replica && !r.graph.nodes.some(n=>n.kind==="agent" && n.remote));
  }
  publish(self:string,to:string):Publication {
    if (self===to) throw Error("不能向本机转发");
    const issued=this.current.issued.filter(g=>g.host===self && this.exists(g));
    const known=new Set(issued.filter(g=>g.to===to).map(g=>g.run));
    let changed=issued.length!==this.current.issued.length;
    for (const r of this.store.current.runs) {
      if (r.replica?.self!==self || !r.replica.hosts.includes(to) || known.has(r.id)) continue;
      issued.push(this.grant(self,to,r));
      changed=true;
    }
    if (changed) this.issue(issued);
    return {host:self,to,generation:this.current.generation,grants:structuredClone(issued.filter(g=>g.to===to))};
  }
  receive(self:string,packet:Publication) {
    const {to,host,generation,grants}=packet;
    if (self!==to || host===to || grants.some(g=>g.host!==host || g.to!==to) || new Set(grants.map(g=>g.run)).size!==grants.length)
      throw Error("共享包来源或接收主机不匹配");
    const current=this.current.received.find(p=>p.host===host && p.to===self);
    if (current && generation<=current.generation) return false;
    const received=this.current.received.filter(p=>p.host!==host && p.to===self);
    received.push(structuredClone(packet));
    const tokens=new Set(received.flatMap(p=>p.grants.map(g=>g.token)));
    this.write({received,downloads:this.current.downloads.filter(d=>tokens.has(d.token))});
    return true;
  }
  authorize(self:string,from:string,id:string,token:string) {
    const g=this.current.issued.find(g=>g.host===self && g.to===from && g.run===id && g.token===token);
    if (!g || !this.exists(g)) throw Error(denied);
    return this.store.run(id);
  }
  /** Independent packages are scoped to their recipient host. Replica access also requires a matching local copy. */
  grants(self:string,scope?:Run) {
    return this.current.received.flatMap(p=>p.to!==self ? [] : p.grants.filter(g=>{
      if (!g.home) return true;
      const r=scope??this.store.current.runs.find(r=>r.id===g.run);
      return r?.id===g.run && r.started===g.started && r.replica?.self===self &&
        r.replica.home===g.home && r.replica.hosts.includes(g.host);
    }));
  }
  require(g:Grant) {
    if (!this.grants(g.to).some(item=>item.token===g.token && item.host===g.host && item.run===g.run)) throw Error(denied);
  }
  forget(token:string) {
    this.write({received:this.current.received.map(p=>({...p,grants:p.grants.filter(g=>g.token!==token)})),
      downloads:this.current.downloads.filter(d=>d.token!==token)});
  }
  catalog(self:string,connected:(host:string)=>boolean) {
    return {incoming:this.grants(self).filter(g=>!g.home).map(g=>({...packageLabel.strip().parse(g),connected:connected(g.host)})),
      outgoing:this.current.issued.filter(g=>!g.home && g.host===self && this.exists(g)).map(({run,to})=>({run,to}))};
  }
  get downloads(){return this.current.downloads;}
  transfer(g:Grant,fileRef:string,enabled:boolean) {
    const downloads=this.current.downloads.filter(d=>d.fileRef!==fileRef || d.token!==g.token);
    if (enabled===(downloads.length!==this.current.downloads.length)) return;
    if (enabled) downloads.push({token:g.token,fileRef});
    this.write({downloads});
  }
}
