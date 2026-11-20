import { withOutputTargets, type Drawing, type RunGraphEdit } from "../shared/flow";
import { links, outputPorts, setLink, type Link } from "./flow-geometry";

type Changes = Omit<RunGraphEdit, "request">;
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
    } else if (previous.x !== node.x || previous.y !== node.y) {
      changes.moves.push({node:node.id, fromX:previous.x, fromY:previous.y, x:node.x, y:node.y});
    }
  }
  changes.links = links(drawing.nodes).filter(edge => !wires.has(edgeKey(edge)));
  return changes;
}

export function rebaseRunDraft(latest: Drawing, changes: Changes): Drawing {
  const moves = new Map(changes.moves.map(move => [move.node, move]));
  const existing = new Set(latest.nodes.map(node => node.id));
  if (changes.nodes.some(node => existing.has(node.id))) throw Error("另一处新增了同一 ID 的节点。请重新放置草稿中对应的新节点。");
  const nodes = latest.nodes.map(node => {
    const move = moves.get(node.id);
    if (move && node.x === move.fromX && node.y === move.fromY) return {...node, x:move.x, y:move.y};
    return node;
  });
  nodes.push(...changes.nodes);
  return changes.links.reduce((graph, edge) => setLink(graph, edge, false, true), {...latest, nodes});
}
