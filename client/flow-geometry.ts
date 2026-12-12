import { outputTargets, withOutputTargets, type Drawing, type FlowNode, type OutputPort } from "../shared/flow";
import {gridStep, nodeHeight, nodeWidth} from "../shared/flow-layout";
import { arrowAtMidpoint, orthoRoutes } from "./flow-route";

export { arrowAtMidpoint };

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }
export interface Camera extends Point { zoom: number }
export type Output = OutputPort;
export interface Outlet { source: string; port: Output }
export interface Link extends Outlet { target: string }
export type RoutedLink = Link & {points:Point[]};
export type Selection = { node: string } | { nodes: readonly string[] } | Link | null;
export type Tool = "select" | "pan" | "box" | FlowNode["kind"];

export {nodeWidth, nodeHeight};
export const toScreen = (p: Point, v: Camera): Point => ({x: p.x * v.zoom + v.x, y: p.y * v.zoom + v.y});
export const toWorld = (p: Point, v: Camera): Point => ({x: (p.x - v.x) / v.zoom, y: (p.y - v.y) / v.zoom});
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const middle = (a: Point, b: Point): Point => ({x:(a.x + b.x)/2, y:(a.y + b.y)/2});
export function selectedIds(selection: Selection): readonly string[] {
  if (!selection) return [];
  if ("node" in selection) return [selection.node];
  return "nodes" in selection ? selection.nodes : [];
}
export function nodeSelection(ids: readonly string[]): Selection {
  return ids.length > 1 ? {nodes:ids} : ids.length ? {node:ids[0]} : null;
}
export function selectionBox(a:Point,b:Point) {
  return {left:Math.min(a.x,b.x),top:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)};
}
export function nodesInBox(nodes:readonly FlowNode[],a:Point,b:Point) {
  const {left,top,width,height}=selectionBox(a,b);
  return nodes.filter(n=>n.x<=left+width && n.x+nodeWidth>=left && n.y<=top+height && n.y+nodeHeight(n)>=top).map(n=>n.id);
}

export function movePositions(nodes:readonly FlowNode[],delta:Point):Map<string,Point> {
  const minX=Math.min(...nodes.map(n=>n.x)), maxX=Math.max(...nodes.map(n=>n.x));
  const minY=Math.min(...nodes.map(n=>n.y)), maxY=Math.max(...nodes.map(n=>n.y));
  const x=Math.max(-1_000_000-minX,Math.min(1_000_000-maxX,Math.round(delta.x)));
  const y=Math.max(-1_000_000-minY,Math.min(1_000_000-maxY,Math.round(delta.y)));
  return new Map(nodes.map(n=>[n.id,{x:n.x+x,y:n.y+y}]));
}

export function duplicateNodes(nodes:readonly FlowNode[],at:Point,existing:readonly FlowNode[],newId:()=>string):FlowNode[] {
  if (!nodes.length) return [];
  const ids=new Map(nodes.map(n=>[n.id,newId()]));
  const center={x:(Math.min(...nodes.map(n=>n.x))+Math.max(...nodes.map(n=>n.x+nodeWidth)))/2,
    y:(Math.min(...nodes.map(n=>n.y))+Math.max(...nodes.map(n=>n.y+nodeHeight(n))))/2};
  const occupied=new Set(existing.map(n=>n.x+":"+n.y));
  let delta={x:at.x-center.x,y:at.y-center.y};
  let positions=movePositions(nodes,delta);
  for(let i=0;i<existing.length && [...positions.values()].some(p=>occupied.has(p.x+":"+p.y));i++) {
    delta={x:delta.x+gridStep*2,y:delta.y+gridStep*2};
    positions=movePositions(nodes,delta);
  }
  return nodes.map(original=>{
    let node:FlowNode={...original,id:ids.get(original.id)!,...positions.get(original.id)!};
    for(const port of outputPorts(original)) {
      const targets=outputTargets(original,port).flatMap(target=>ids.has(target)?[ids.get(target)!]:[]);
      node=withOutputTargets(node,port,targets);
    }
    if(node.kind==="agent" && node.worktree) {
      const {base,archiveOnMerge}=node.worktree;
      node={...node,worktree:{base,archiveOnMerge}};
    }
    // A relay follows its source into the copy. A source left behind leaves relay on with no node chosen.
    if(node.kind==="agent" && node.relay) node={...node,relay:ids.get(node.relay)??""};
    if(node.kind==="webhook" && node.pullRequest?.node) {
      const source=ids.get(node.pullRequest.node);
      node={...node,pullRequest:source?{...node.pullRequest,node:source}:{autoMerge:node.pullRequest.autoMerge}};
    }
    return node;
  });
}
const clampZoom = (value: number) => Math.max(.00001, Math.min(3, value));
export function zoomAt(camera: Camera, previous: Point, desired: number, anchor = previous): Camera {
  const world = toWorld(previous, camera), zoom = clampZoom(desired);
  return { x:anchor.x-world.x*zoom, y:anchor.y-world.y*zoom, zoom };
}
/** Frames the nodes and their lines. Pass the routes already drawn to skip routing them again. */
export function fitCamera(nodes: readonly FlowNode[], size: Size, padding=50, routes?: readonly RoutedLink[]): Camera {
  if (!nodes.length) return {x:size.width / 2, y:size.height / 2, zoom:1};
  let left = Math.min(...nodes.map(n=>n.x)), top = Math.min(...nodes.map(n=>n.y));
  let right = Math.max(...nodes.map(n=>n.x+nodeWidth)), bottom = Math.max(...nodes.map(n=>n.y+nodeHeight(n)));
  for(const line of routes ?? routedLinks(nodes))for(const p of line.points){
    left=Math.min(left,p.x);right=Math.max(right,p.x);top=Math.min(top,p.y);bottom=Math.max(bottom,p.y);
  }
  const zoom = clampZoom(Math.min(1.2,(Math.max(64,size.width-padding*2))/(right-left),(Math.max(64,size.height-padding*2))/(bottom-top)));
  return {x:(size.width-(right+left)*zoom)/2, y:(size.height-(bottom+top)*zoom)/2, zoom};
}
export function place(p: Point, snap: boolean, kind: FlowNode["kind"]="agent", peers: readonly FlowNode[]=[], movingId?: string): Point {
  const bound = (value: number) => Math.min(1_000_000, Math.max(-1_000_000, Math.round(value)));
  if (!snap) return {x:bound(p.x), y:bound(p.y)};
  const half = nodeHeight({kind}) / 2;
  const origin = nodeHeight({kind:"agent"}) / 2;
  const center = p.y + half;
  const onGrid = (value: number) => Math.round(value / gridStep) * gridStep;
  let row = origin + onGrid(center - origin);
  // Also allow alignment with a neighbour that was positioned with snapping off.
  let closest = gridStep / 2, nearestX = Infinity;
  for (const peer of peers) {
    if (peer.id === movingId) continue;
    const peerY = portAt(peer, "in").y;
    const dy = Math.abs(peerY - center), dx = Math.abs(peer.x - p.x);
    if (dy < closest || (dy === closest && dx < nearestX)) {
      row = peerY;
      closest = dy;
      nearestX = dx;
    }
  }
  return {x:bound(onGrid(p.x)), y:bound(row - half)};
}
export function portAt(n: FlowNode, port: Output | "in"): Point {
  const h = nodeHeight(n);
  if (port === "no") return {x:n.x+nodeWidth/2, y:n.y+h};
  return {x:n.x+(port === "in"?0:nodeWidth), y:n.y+h/2};
}
export const outputPorts = (n: FlowNode): Output[] => n.kind==="agent" ? ["next"] : ["yes","no"];
export function outletAt(nodes: readonly FlowNode[], p: Point, radius: number): Outlet | null {
  let closest: Outlet | null = null, best = radius;
  for (let i=nodes.length-1;i>=0;i--) {
    const n = nodes[i];
    for (const port of outputPorts(n)) {
      const offset = distance(portAt(n,port),p);
      if(offset<=best&&(!closest||offset<best)){
        best=offset;
        closest={source:n.id,port};
      }
    }
  }
  return closest;
}
export function contains(n: FlowNode, p: Point, margin = 0): boolean {
  const w = nodeWidth / 2, h = nodeHeight(n) / 2;
  const dx = Math.abs(p.x - n.x - w) / (w+margin), dy = Math.abs(p.y - n.y - h) / (h+margin);
  return n.kind==="agent" ? dx <= 1 && dy <= 1 : dx+dy <= 1;
}
export function links(nodes: readonly FlowNode[]): Link[] {
  return nodes.flatMap(node => outputPorts(node).flatMap(port =>
    outputTargets(node, port).map(target => ({source:node.id, port, target}))));
}
export const sameLink = (a: Link, b: Link) => a.source===b.source && a.port===b.port && a.target===b.target;
export function reverseLinkAt(edges: readonly Link[], nodes: readonly FlowNode[], target: string, p: Point, radius: number): Link | undefined {
  const outlet=outletAt(nodes,p,radius);
  if(!outlet)return;
  const candidate={...outlet,target};
  return edges.find(edge=>sameLink(edge,candidate));
}
export function setLink(graph: Drawing, link: Link, remove = false): Drawing {
  const source = graph.nodes.find(n=>n.id===link.source);
  if (!source || !outputPorts(source).includes(link.port) || !graph.nodes.some(n=>n.id===link.target)) return graph;
  const targets = outputTargets(source, link.port);
  const exists = targets.includes(link.target);
  if (remove ? !exists : exists) return graph;
  const next = remove ? targets.filter(id=>id!==link.target) : [...targets, link.target];
  const changed = withOutputTargets(source, link.port, next);
  return {...graph,nodes:graph.nodes.map(n=>n===source?changed:n)};
}
export function removeNode(graph: Drawing, id: string): Drawing {
  if (!graph.nodes.some(n=>n.id===id)) return graph;
  const nodes = graph.nodes.filter(n=>n.id!==id).map(node => {
    for (const port of outputPorts(node)) {
      const targets = outputTargets(node, port);
      if (targets.includes(id)) node = withOutputTargets(node, port, targets.filter(target=>target!==id));
    }
    return node;
  });
  const entries=graph.entries?.filter(entry=>entry!==id);
  return {...graph,nodes,entries,entry:entries ? entries[0]??null : graph.entry===id?null:graph.entry};
}
// Orthogonal leads start outside the source and always enter the left side of the target.
export function route(source: FlowNode, port: Output, target: Point, targetNode?: FlowNode, offset = 0): Point[] {
  const from = portAt(source,port);
  if (port !== "no" && target.x > from.x && target.y === from.y) return [from, target];
  const lead = 24, approach = target.x - lead - offset;
  const points: Point[] = [from];
  const add=(x:number,y:number)=>points.push({x,y});
  if (port==="no") {
    const below = Math.max(from.y+lead, targetNode ? targetNode.y+nodeHeight(targetNode)+lead : from.y+lead)+offset;
    if (approach>from.x && target.y>=from.y+lead) add(from.x,target.y);
    else {add(from.x,below);add(approach,below);add(approach,target.y);}
  } else if (target.x-from.x>=lead*2) {
    const mid=(from.x+target.x)/2;
    add(mid,from.y);add(mid,target.y);
  } else {
    const below = Math.max(source.y+nodeHeight(source),targetNode?targetNode.y+nodeHeight(targetNode):target.y)+lead+offset;
    add(from.x+lead+offset,from.y);add(from.x+lead+offset,below);add(approach,below);add(approach,target.y);
  }
  add(target.x,target.y);
  return points.filter((p,i)=>i===0||p.x!==points[i-1].x||p.y!==points[i-1].y);
}
/**
 * Everything `routedLinks` reads from the nodes, in order. Editing a task description or a
 * name keeps it the same, so the routes can be reused.
 */
export function routeSignature(nodes: readonly FlowNode[]): string {
  return nodes.map(n => [n.id, n.kind, n.x, n.y, ...outputPorts(n).map(port => outputTargets(n, port).join(" "))].join(",")).join(";");
}
/**
 * Every link of the graph, routed together so lines go around nodes and keep apart from each other.
 * `quick` takes the older per-link Z shapes, which cost almost nothing, for frames that redraw while a node is dragged.
 */
export function routedLinks(nodes: readonly FlowNode[], quick = false): RoutedLink[] {
  return quick ? quickLinks(nodes) : orthoRoutes(nodes);
}
// Reserve a separate horizontal track where return paths would cover one another.
function quickLinks(nodes: readonly FlowNode[]): RoutedLink[] {
  const lookup = new Map(nodes.map(n=>[n.id,n]));
  const tracks = new Map<number,{left:number;right:number}[]>();
  return links(nodes).flatMap(edge=>{
    const source=lookup.get(edge.source),target=lookup.get(edge.target);
    if(!source||!target)return [];
    const input=portAt(target,"in"),bottom=Math.max(source.y+nodeHeight(source),target.y+nodeHeight(target));
    for(let offset=0;;offset+=16){
      const points=route(source,edge.port,input,target,offset);
      const index=points.findIndex((p,i)=>i>0 && p.y>bottom && p.y===points[i-1].y);
      if(index!==-1){
        const a=points[index-1],b=points[index],left=Math.min(a.x,b.x),right=Math.max(a.x,b.x);
        const occupied=tracks.get(a.y)??[];
        if(occupied.some(t=>left<t.right && right>t.left))continue;
        occupied.push({left,right});tracks.set(a.y,occupied);
      }
      return [{...edge,points}];
    }
  });
}
export function lineHit(points: Point[], p: Point, tolerance: number): boolean {
  return points.slice(1).some((b,i)=>{
    const a=points[i];
    return distance(p,{x:Math.max(Math.min(a.x,b.x),Math.min(Math.max(a.x,b.x),p.x)),
      y:Math.max(Math.min(a.y,b.y),Math.min(Math.max(a.y,b.y),p.y))}) <= tolerance;
  });
}
