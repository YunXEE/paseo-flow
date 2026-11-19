import type { FlowNode, OutputPort } from "./flow";

export const nodeWidth = 168;
export const nodeHeight = (n: Pick<FlowNode,"kind">) => n.kind==="agent" ? 68 : 100;

export function successorPosition(nodes:FlowNode[], source:FlowNode, port:OutputPort, next:FlowNode) {
  const gap=24, limit=1_000_000, h=nodeHeight(next);
  const x=Math.min(limit,source.x+(port==="no" ? nodeWidth/2 : nodeWidth)+72);
  const preferredY=port==="no" ? source.y+nodeHeight(source)+72 : source.y+(nodeHeight(source)-h)/2;
  const start=Math.max(-limit,Math.min(limit,preferredY));
  const column=nodes.filter(n=>x<n.x+nodeWidth+gap && n.x<x+nodeWidth+gap);
  const overlap=(y:number)=>column.find(n=>y<n.y+nodeHeight(n)+gap && n.y<y+h+gap);
  let y=start;
  for (let n=overlap(y);n;n=overlap(y)) y=n.y+nodeHeight(n)+gap;
  if (y>limit) {
    y=start;
    for (let n=overlap(y);n;n=overlap(y)) y=n.y-h-gap;
  }
  return {x,y};
}
