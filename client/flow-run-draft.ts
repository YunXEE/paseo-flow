import { canEditPendingNode, replaceRunNodeSettings, runNodeSettings, runOverview, sameNodeSettings, sameRunOverview, withOutputTargets, type Drawing, type Run, type RunGraphEdit } from "../shared/flow";
import { links, outputPorts, setLink, type Link } from "./flow-geometry";
import { tr } from "./i18n";

type Changes = Omit<RunGraphEdit, "request">;
export function hasRunGraphChanges(delta: Changes): boolean {
  return !!(delta.nodes.length || delta.links.length || delta.moves.length || delta.updates?.length || delta.overview);
}
const edgeKey = (edge: Link) => [edge.source, edge.port, edge.target].join(":");

export function runGraphChanges(base: Drawing, drawing: Drawing): Changes {
  const original = new Map(base.nodes.map(node => [node.id, node]));
  const wires = new Set(links(base.nodes).map(edgeKey));
  const changes: Changes = {nodes:[], links:[], moves:[]};
  for (const node of drawing.nodes) {
    const previous = original.get(node.id);
    if (!previous) {
      // Outlets travel as separate additions so a patch cannot replace an existing wire.
      changes.nodes.push(outputPorts(node).reduce((copy, port) => withOutputTargets(copy, port, []), node));
    } else if (previous !== node) {
      if (previous.x !== node.x || previous.y !== node.y)
        changes.moves.push({node:node.id, fromX:previous.x, fromY:previous.y, x:node.x, y:node.y});
      const before = runNodeSettings(previous), after = runNodeSettings(node);
      if (!sameNodeSettings(before,after)) (changes.updates ??= []).push({node:node.id,before,after});
    }
  }
  changes.links = links(drawing.nodes).filter(edge => !wires.has(edgeKey(edge)));
  if (!sameRunOverview(base, drawing)) changes.overview = {before:runOverview(base), after:runOverview(drawing)};
  return changes;
}

export function rebaseRunDraft(latest: Drawing, changes: Changes, states?: Run["states"]): Drawing {
  const moves = new Map(changes.moves.map(move => [move.node, move]));
  const edits = new Map(changes.updates?.map(update => [update.node,update]));
  const existing = new Set(latest.nodes.map(node => node.id));
  if (changes.nodes.some(node => existing.has(node.id))) throw Error(tr("另一处新增了同一 ID 的节点。请重新放置草稿中对应的新节点。"));
  const nodes = latest.nodes.map(node => {
    const edit = edits.get(node.id);
    if (edit && (!states || canEditPendingNode(states[node.id])) && sameNodeSettings(runNodeSettings(node),edit.before))
      node = replaceRunNodeSettings(node,edit.after);
    const move = moves.get(node.id);
    if (move && node.x === move.fromX && node.y === move.fromY) return {...node, x:move.x, y:move.y};
    return node;
  });
  nodes.push(...changes.nodes);
  // 通用设置 changed elsewhere in the meantime keeps the latest, as a conflicting node does.
  const overview = changes.overview && sameRunOverview(latest, changes.overview.before) ? changes.overview.after : undefined;
  const {goal, suggestedSubagents, ...rest} = latest;
  const settled: Drawing = overview ? {...rest, ...overview, nodes} : {...latest, nodes};
  return changes.links.reduce((graph, edge) => setLink(graph, edge), settled);
}
