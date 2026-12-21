import type { DeliveryItem, Execution, Receipt, Run, WorkNode } from "../shared/flow";
import { hasHumanGate } from "./flow-collaboration";

export function reviewItems(items:DeliveryItem[] = []) {
  return items.filter(item=>item.manualReview).map(item=>item.id);
}
export function needsReview(run:Run,node:WorkNode) {
  const items=node.deliverables??[];
  if(reviewItems(items).length)return true;
  // Preserve templates authored before explicit per-item review (including their downstream decision nodes).
  return !hasHumanGate(run,node) && (!items.length || items.some(i=>!i.check && i.manualReview===undefined));
}

const placeholder=/^(?:已?完成|已?通过|已?满足|待定|待补充|未完成|未通过|待验证|待处理|失败|不通过|进行中|无|done|ok|yes|pass(?:ed)?|pending|failed|todo|n\/a)[。.!！\s]*$/i;
export function checkProof(item:DeliveryItem,value:string,evidence?:string[]) {
  const count=item.criteria?.length??0;
  if((count || item.manualReview!==undefined) && placeholder.test(value.trim()))
    throw Error("请交付具体结果或定位，不能只填写状态");
  if((evidence?.length??0)!==count)throw Error("请按验收标准顺序逐条提供 evidence，共 "+count+" 条");
  for(const [index,fact] of (evidence??[]).entries()) {
    if(!fact.trim() || placeholder.test(fact.trim()) || fact.trim()===item.criteria![index].trim())
      throw Error("第 "+(index+1)+" 条缺少实际证据，请提供位置、数据或核对结果");
  }
}

export function checkCandidate(node:WorkNode,receipts:Receipt[]) {
  const expected=new Map((node.deliverables??[]).map(item=>[item.id,item]));
  for(const r of receipts) {
    const item=expected.get(r.itemId);
    if(!item || !r.value.trim())throw Error("交付清单与本轮任务不符");
    checkProof(item,r.value,r.evidence);
    expected.delete(r.itemId);
  }
  if(expected.size)throw Error("交付清单与本轮任务不符");
}

export function assignRound(run:Run,state:Execution,workspace:string) {
  const existing=state.rounds?.find(v=>v.visit===state.visit);
  if(existing)return existing.round;
  const rounds=Object.values(run.states).flatMap(s=>s.rounds??[]).filter(x=>x.workspace===workspace);
  const round=rounds.reduce((m,x)=>Math.max(m,x.round),0)+1;
  (state.rounds??=[]).push({visit:state.visit,workspace,round});
  return round;
}
