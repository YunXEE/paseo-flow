import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { dbSchema, type Database, type Run } from "../shared/flow";
import { alignLegacyPortRows } from "../shared/flow-layout";
import { recoverJoinWaits } from "./flow-engine";
import { restoreDeliveryReviews } from "./flow-delivery-review";

export class FlowStore {
  private db: Database;
  constructor(private file = join(process.env.PASEO_HOME || join(homedir(),".paseo"),"flow-workbench","state.json")) {
    this.db = existsSync(file) ? dbSchema.parse(JSON.parse(readFileSync(file,"utf8"))) : {version:1,portGridAligned:true,drawings:[],runs:[]};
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
  change<T>(fn: (db: Database)=>T): T {
    const next=structuredClone(this.db);
    const result=fn(next);
    this.write(next);
    return result;
  }
  clearRecords() {
    this.write({...this.db,drawings:[],runs:[]});
  }
  private write(next: Database) {
    mkdirSync(dirname(this.file),{recursive:true});
    writeFileSync(this.file+".tmp",JSON.stringify(next),"utf8");
    renameSync(this.file+".tmp",this.file);
    this.db=next;
  }
  update<T>(id: string, fn:(r: Run)=>T): T {
    return this.change(db=>{const r=db.runs.find(x=>x.id===id);if (!r) throw Error("找不到这次运行");return fn(r);});
  }
}
