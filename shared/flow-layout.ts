import { outputTargets, type FlowNode, type OutputPort } from "./flow";

export const nodeWidth = 168;
export const nodeHeight = (n: Pick<FlowNode,"kind">) => n.kind==="agent" ? 68 : 100;
export const gridStep = 12;

// The old editor snapped top edges. On one visual row this left a diamond's
// lateral ports four units below an Agent's. Only repair connected grid rows.
export function alignLegacyPortRows(nodes: FlowNode[]): FlowNode[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const straight = new Map(nodes.map(node => [node.id, [] as string[]]));
  const toAlign = new Set<string>();
  const halfDifference = (nodeHeight({kind:"human"}) - nodeHeight({kind:"agent"})) / 2;
  const offset = halfDifference - Math.round(halfDifference / gridStep) * gridStep;
  for (const source of nodes) {
    for (const id of outputTargets(source, source.kind === "agent" ? "next" : "yes")) {
      const target = byId.get(id);
      if (!target) continue;
      const fromY = source.y + nodeHeight(source) / 2;
      const toY = target.y + nodeHeight(target) / 2;
      if (fromY === toY) {
        straight.get(source.id)!.push(id);
        straight.get(id)!.push(source.id);
      } else if ((source.kind === "agent") !== (target.kind === "agent") && source.y % gridStep === 0 && target.y % gridStep === 0) {
        const agentFirst = source.kind === "agent";
        if ((agentFirst ? toY-fromY : fromY-toY) === offset) {
          toAlign.add(agentFirst ? target.id : source.id);
        }
      }
    }
  }
  // An already level continuation (including a quick-appended Agent) must move
  // with its row or fixing one wire would introduce a jog in its neighbour.
  for (const id of toAlign) for (const peer of straight.get(id)!) toAlign.add(peer);
  return toAlign.size ? nodes.map(node => toAlign.has(node.id) ? {...node, y:node.y-offset} : node) : nodes;
}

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
