import { randomUUID } from "node:crypto";
import type { Answer, Envelope, ExchangeResult, Grant, Operation } from "../shared/flow-exchange";
import { denied, ExchangeAccess, unavailable } from "./flow-exchange-access";

export class Offline extends Error { constructor(){ super(unavailable); } }
type Pending={message:Envelope;resolve:(reply:ExchangeResult)=>void;reject:(error:Error)=>void};

/** The source and recipient keep no network listeners. A dual-connected Paseo renderer relays these RPCs. */
export class ExchangeChannel {
  private readonly waiting=new Map<string,Pending>();
  private readonly alive=new Map<string,number>();
  private readonly listeners=new Set<(publish:boolean)=>void>();
  private disposed=false;
  constructor(private readonly access:ExchangeAccess,private readonly timeoutMs=12000) {}
  notify(publish:boolean) { for (const callback of this.listeners) callback(publish); }
  subscribe(callback:(publish:boolean)=>void) {
    this.listeners.add(callback);
    return ()=>{this.listeners.delete(callback);};
  }
  touch(host:string){this.alive.set(host,Date.now());}
  connected=(host:string)=>Date.now()-(this.alive.get(host)??0)<25000;
  list(peers:string[]) {
    return [...this.waiting.values()].filter(p=>peers.includes(p.message.to)).slice(0,32).map(p=>p.message);
  }
  reconcile(self:string) {
    const valid=new Set(this.access.grants(self).map(g=>g.token));
    for (const p of this.waiting.values()) if (!valid.has(p.message.token)) p.reject(Error(denied));
  }
  answer({id,from,to,result}:Answer) {
    const p=this.waiting.get(id);
    if (!p || from!==p.message.to || to!==p.message.from) return false;
    const op=p.message.op;
    if (result.type!=="error" && result.type!==op.type) return false;
    if (result.type==="chunk" && (op.type!=="chunk" || op.fileRef!==result.fileRef || op.offset!==result.offset)) return false;
    if (result.type==="manifest" && result.records.some(r=>r.host!==from || r.run!==p.message.run)) return false;
    if (result.type==="search" && [...result.matches,...result.unavailable].some(m=>m.host!==from || m.run!==p.message.run)) return false;
    this.touch(from);
    if (result.type==="error" && result.reason==="denied") {
      this.access.forget(p.message.token);
      this.reconcile(to);
    } else p.resolve(result);
    return true;
  }
  async send<T extends Operation>(g:Grant,op:T):Promise<Extract<ExchangeResult,{type:T["type"]}>> {
    this.access.require(g);
    if (this.disposed || !this.connected(g.host)) throw new Offline();
    const id=randomUUID();
    const result=await new Promise<ExchangeResult>((resolve,reject)=>{
      const timeout=setTimeout(()=>{
        this.waiting.delete(id);
        this.alive.delete(g.host);
        reject(new Offline());
      },this.timeoutMs);
      const finish=()=>{clearTimeout(timeout);this.waiting.delete(id);};
      this.waiting.set(id,{message:{id,from:g.to,to:g.host,run:g.run,token:g.token,op},
        resolve:r=>{finish();resolve(r);},reject:e=>{finish();reject(e);}});
      this.notify(false);
    });
    this.access.require(g);
    if (result.type==="error") throw Error(result.reason==="denied" ? denied : "未找到原件，或来源校验失败");
    return result as Extract<ExchangeResult,{type:T["type"]}>;
  }
  dispose() {
    this.disposed=true;
    this.listeners.clear();
    this.alive.clear();
    for (const p of this.waiting.values()) p.reject(new Offline());
  }
}
