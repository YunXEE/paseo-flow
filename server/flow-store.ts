import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { dbSchema, isWaitingForJoin, type Database, type Run } from "../shared/flow";
import { migrateRetiredDecisions } from "../shared/flow-legacy";
import { alignLegacyPortRows } from "../shared/flow-layout";
import { recoverJoinWaits } from "./flow-engine";
import { restoreDeliveryReviews } from "./flow-delivery-review";

function readDatabase(file: string): Database {
  const raw = JSON.parse(readFileSync(file,"utf8"));
  if (Array.isArray(raw?.drawings)) raw.drawings.forEach(migrateRetiredDecisions);
  const converted: string[][] = Array.isArray(raw?.runs)
    ? raw.runs.map((run: {graph?:unknown} | null) => migrateRetiredDecisions(run?.graph))
    : [];
  const db = dbSchema.parse(raw);
  for (const [index, run] of db.runs.entries()) {
    if (run.status !== "active") continue;
    for (const id of converted[index]) {
      const state = run.states[id];
      if (!state || (state.phase !== "running" && state.phase !== "blocked") || isWaitingForJoin(state)) continue;
      state.phase = "blocked";
      state.launch = "none";
      state.reason = "原量化判断已转为人工判断，请选择是或否";
      delete state.requiredAction;
    }
  }
  return db;
}

export class FlowStore {
  private db: Database;
  private readonly listeners = new Set<(run?:string)=>void>();
  constructor(private file = join(process.env.PASEO_HOME || join(homedir(),".paseo"),"flow-workbench","state.json")) {
    this.db = existsSync(file) ? readDatabase(file) : {version:1,portGridAligned:true,drawings:[],runs:[]};
    if (!this.db.portGridAligned) {
      for (const graph of [...this.db.drawings, ...this.db.runs.map(run => run.graph)]) {
        graph.nodes = alignLegacyPortRows(graph.nodes);
      }
      this.db.portGridAligned = true;
    }
    for (const run of this.db.runs) {
      restoreDeliveryReviews(run);
      recoverJoinWaits(run);
    }
  }
  get evidenceDirectory() { return join(dirname(this.file),"previews"); }
  get current(): Readonly<Database> { return this.db; }
  run(id: string): Run {
    const r=this.db.runs.find(x=>x.id===id);
    if (!r) throw Error("找不到这次运行");
    return r;
  }
  subscribe(listener:(run?:string)=>void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  /** A quiet change records bookkeeping that no client shows, such as what a peer host already took. */
  change<T>(fn: (db: Database)=>T, run?:string, quiet=false): T {
    const next=structuredClone(this.db);
    const result=fn(next);
    // A revision is local to this copy, whether the change came from a user, a submission or a peer.
    // Keep only each decision's last change. Deleting it must not preserve its old text.
    for (const current of next.runs) {
      if (run && run!==current.id) continue;
      const previous=this.db.runs.find(item=>item.id===current.id);
      if (current.replica) {
        // Replicate changes to our own states only. Importing a peer or updating an
        // acknowledgement must not advance the mirror and trigger a feedback loop.
        for (const [id,state] of Object.entries(current.states)) {
          if (current.replica.owners[id]!==current.replica.self) continue;
          const old=previous?.states[id];
          if (!isDeepStrictEqual(old,state)) state.ownerRevision=(old?.ownerRevision??0)+1;
        }
      }
      if (!previous || current.decisionRevision===previous.decisionRevision) continue;
      const changes=new Map(previous.decisionChanges?.map(change=>[change.id,change]));
      const before=new Map(previous.decisions?.map(item=>[item.id,item]));
      const revision=current.decisionRevision??0;
      for (const item of current.decisions??[]) {
        if (JSON.stringify(item)!==JSON.stringify(before.get(item.id)))
          changes.set(item.id,{id:item.id,node:item.node,revision,removed:false});
        before.delete(item.id);
      }
      for (const item of before.values()) changes.set(item.id,{id:item.id,node:item.node,revision,removed:true});
      current.decisionChanges=[...changes.values()];
    }
    this.write(next,run,quiet);
    return result;
  }
  clearRecords(departed: string[] = []) {
    this.write({...this.db,drawings:[],runs:[],...(departed.length && {departed:[...(this.db.departed??[]),...departed].slice(-4000)})});
  }
  private write(next: Database, run?:string, quiet=false) {
    mkdirSync(dirname(this.file),{recursive:true});
    writeFileSync(this.file+".tmp",JSON.stringify(next),"utf8");
    renameSync(this.file+".tmp",this.file);
    this.db=next;
    if (!quiet) this.touch(run);
  }
  /** Tells clients that something they show about a run changed. */
  touch(run?:string) {
    for (const notify of this.listeners) {
      try { notify(run); }
      catch (error) { console.warn("[Flow] 写入后通知客户端失败",error instanceof Error?error.message:error); }
    }
  }
  update<T>(id: string, fn:(r: Run)=>T, quiet=false): T {
    return this.change(db=>{const r=db.runs.find(x=>x.id===id);if (!r) throw Error("找不到这次运行");return fn(r);},id,quiet);
  }
}
