import { outputTargets, type FlowNode, type OutputPort } from "../shared/flow";
import { nodeHeight, nodeWidth } from "../shared/flow-layout";

/**
 * Orthogonal connector routing for Flow graphs. Links that run left to right across one column gap
 * are laid out first as shared vertical tracks (`bundleRoutes`): lines from one outlet, into one node,
 * or between a group of outlets that all feed the same group of nodes merge onto one track, as long as
 * the drawing still reads as exactly the links that exist. The rest follows Wybrow, Marriott and
 * Stuckey, "Orthogonal Connector Routing" (2009): a sparse grid around the nodes, A* with costs for
 * length, bends, crossings and overlaps, then nudging parallel segments apart inside each channel.
 * Written for Flow and measured on large real run graphs.
 */
export interface RoutePoint { x: number; y: number }
export interface RouteEdge { source: string; port: OutputPort; target: string }
export type Route = RouteEdge & { points: RoutePoint[] };
/** An arrow head on a route: where it sits and which way it points, in world coordinates. */
export interface Arrow { x: number; y: number; dx: number; dy: number }

export const routeDefaults = {
  /** Clearance between a line and a node, also the length of the stubs at the ports. */
  margin: 12,
  /** Distance between parallel lines in one channel. */
  spacing: 8,
  /** What one bend costs, in pixels of length. */
  bendCost: 100,
  /** What crossing an unrelated line costs, in pixels of length. */
  crossCost: 400,
  /** What meeting an unrelated line at a point where either of them turns costs: the lines would read as joined. */
  touchCost: 800,
  /** Overlapping an unrelated line multiplies the length by 1 + overlapCost. */
  overlapCost: 6,
  /** Each unrelated parallel line within two spacings multiplies the length by 1 + crowdCost. */
  crowdCost: 1.5,
  /** Lines from the same outlet or into the same target share a track at this length factor. */
  shareDiscount: 0.6,
  /** Length factor inside a node's margin. */
  marginCost: 4,
  /** Length factor through a node. Nodes are soft obstacles, so a route always exists. */
  obstacleCost: 60,
  /** A channel narrower than this centres its lines. */
  centerWidth: 160,
  /** Nudged lines keep at least this far from nodes. */
  clearance: 6,
  /** Rip-up-and-reroute passes after the first placement. */
  passes: 2,
  /** Distance between the shared vertical tracks of one column gap. */
  trackSpacing: 16,
  /** What one more vertical track in a column gap costs against one more crossing (100). */
  trackCost: 200,
};
export type RouteOptions = typeof routeDefaults;

export const ports = (n: FlowNode): OutputPort[] => n.kind === "agent" ? ["next"] : ["yes", "no"];
export function portPoint(n: FlowNode, port: OutputPort | "in"): RoutePoint {
  const h = nodeHeight(n);
  if (port === "no") return { x: n.x + nodeWidth / 2, y: n.y + h };
  return { x: n.x + (port === "in" ? 0 : nodeWidth), y: n.y + h / 2 };
}
export const distance = (a: RoutePoint, b: RoutePoint) => Math.hypot(a.x - b.x, a.y - b.y);
const lowerBound = (a: readonly number[], v: number) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; } return lo; };
const upperBound = (a: readonly number[], v: number) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= v) lo = m + 1; else hi = m; } return lo; };

/** The arrow halfway along a route, as earlier Flow versions drew it. */
export function arrowAtMidpoint(points: readonly RoutePoint[]): Arrow | null {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += distance(points[i - 1], points[i]);
  let remaining = length / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], segment = distance(a, b);
    if (remaining >= segment) { remaining -= segment; continue; }
    const dx = (b.x - a.x) / segment, dy = (b.y - a.y) / segment;
    return { x: a.x + remaining * dx, y: a.y + remaining * dy, dx, dy };
  }
  return null;
}

// Lines run only along these coordinates: node edges grown by the margin, port rows,
// a diamond's centre column, the shared tracks already laid out and a frame around everything.
function buildGrid(nodes: readonly FlowNode[], o: RouteOptions, tracks: Iterable<number> = []) {
  const m = o.margin, xsSet = new Set<number>(tracks), ysSet = new Set<number>();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes) {
    const h = nodeHeight(n);
    xsSet.add(n.x - m); xsSet.add(n.x + nodeWidth + m);
    ysSet.add(n.y - m); ysSet.add(n.y + h + m); ysSet.add(n.y + h / 2);
    if (n.kind !== "agent") xsSet.add(n.x + nodeWidth / 2);
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + nodeWidth); maxY = Math.max(maxY, n.y + h);
  }
  const ring = 3 * m + 24;
  xsSet.add(minX - ring); xsSet.add(maxX + ring); ysSet.add(minY - ring); ysSet.add(maxY + ring);
  const xs = [...xsSet].sort((a, b) => a - b), ys = [...ysSet].sort((a, b) => a - b);
  const nx = xs.length, ny = ys.length;
  // Length factors of the horizontal edge right of each grid point and the vertical edge below it.
  const multH = new Float32Array(nx * ny).fill(1), multV = new Float32Array(nx * ny).fill(1);
  const mark = (l: number, t: number, r: number, b: number, mult: number) => {
    const j0 = upperBound(ys, t), j1 = lowerBound(ys, b) - 1;
    const i0 = Math.max(0, upperBound(xs, l) - 1), i1 = Math.min(nx - 2, lowerBound(xs, r) - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const e = j * nx + i; if (multH[e] < mult) multH[e] = mult; }
    const c0 = upperBound(xs, l), c1 = lowerBound(xs, r) - 1;
    const r0 = Math.max(0, upperBound(ys, t) - 1), r1 = Math.min(ny - 2, lowerBound(ys, b) - 1);
    for (let j = r0; j <= r1; j++) for (let i = c0; i <= c1; i++) { const e = j * nx + i; if (multV[e] < mult) multV[e] = mult; }
  };
  for (const n of nodes) {
    const h = nodeHeight(n);
    mark(n.x - m, n.y - m, n.x + nodeWidth + m, n.y + h + m, o.marginCost);
    mark(n.x, n.y, n.x + nodeWidth, n.y + h, o.obstacleCost);
  }
  const radius = 2 * o.spacing;
  const near = (values: number[]) => values.map((v, i) => {
    const out: number[] = [];
    for (let k = i - 1; k >= 0 && v - values[k] < radius; k--) out.push(k);
    for (let k = i + 1; k < values.length && values[k] - v < radius; k++) out.push(k);
    return out;
  });
  return { xs, ys, nx, ny, multH, multV, index: (x: number, y: number) => lowerBound(ys, y) * nx + lowerBound(xs, x), nearX: near(xs), nearY: near(ys) };
}

/** A binary min-heap of search states keyed by their estimated cost. */
class Heap {
  private keys: number[] = [];
  private values: number[] = [];
  get size() { return this.keys.length; }
  push(key: number, value: number) {
    const k = this.keys, v = this.values;
    let i = k.length; k.push(key); v.push(value);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = value;
  }
  pop() {
    const k = this.keys, v = this.values, top = v[0], lastK = k.pop()!, lastV = v.pop()!, n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lastK) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lastK; v[i] = lastV;
    }
    return top;
  }
}

/** Drops repeated points and the middle of three collinear points. */
function simplify(points: readonly RoutePoint[]): RoutePoint[] {
  const out: RoutePoint[] = [];
  for (const p of points) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.y - p.y) < 1e-6) continue;
    out.push({ x: p.x, y: p.y });
  }
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    if ((Math.abs(a.x - b.x) < 1e-6 && Math.abs(b.x - c.x) < 1e-6) || (Math.abs(a.y - b.y) < 1e-6 && Math.abs(b.y - c.y) < 1e-6)) out.splice(i, 1);
  }
  return out;
}

export function routeEdges(nodes: readonly FlowNode[]): RouteEdge[] {
  return nodes.flatMap(node => ports(node).flatMap(port => outputTargets(node, port).map(target => ({ source: node.id, port, target }))));
}

// ---- Reading a drawing back ---------------------------------------------------------------------
// Where lines touch, a reader sees one of two things: a join, where some line turns or ends, or a
// crossing, where every line passes straight through and the horizontal one jumps. Shared tracks are
// only safe while following the ink from an outlet leads to exactly the nodes that outlet links to.

interface Piece { r: number; h: boolean; c: number; lo: number; hi: number; a: RoutePoint; b: RoutePoint }
const halfStep = (v: number) => Math.round(v * 2) / 2;
const pointKey = (x: number, y: number) => `${halfStep(x)},${halfStep(y)}`;

function piecesOf(routes: readonly { points: readonly RoutePoint[] }[]): Piece[] {
  const out: Piece[] = [];
  routes.forEach((route, r) => {
    const P = route.points;
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i], h = Math.abs(a.y - b.y) < .5, v = Math.abs(a.x - b.x) < .5;
      if (h === v) continue;
      out.push(h ? { r, h, c: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x), a, b } : { r, h, c: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y), a, b });
    }
  });
  return out;
}
function cornersOf(routes: readonly { points: readonly RoutePoint[] }[]) {
  const corners = new Map<string, RoutePoint>();
  for (const route of routes) for (const p of route.points) corners.set(pointKey(p.x, p.y), p);
  return corners;
}
const lineKey = (h: boolean, c: number) => (h ? "h" : "v") + halfStep(c);
function byLine(pieces: readonly Piece[]) {
  const lines = new Map<string, Piece[]>();
  for (const p of pieces) { const k = lineKey(p.h, p.c); const list = lines.get(k); if (list) list.push(p); else lines.set(k, [p]); }
  return lines;
}

/**
 * Which ways line leaves each corner or end of a route (1 right, 2 left, 4 down, 8 up) and which routes touch it.
 * Three or four ways make a join.
 */
function inkAtCorners(pieces: readonly Piece[], corners: ReadonlyMap<string, RoutePoint>) {
  const lines = byLine(pieces);
  const out = new Map<string, { p: RoutePoint; ways: number; routes: Set<number> }>();
  for (const [k, p] of corners) {
    let ways = 0; const routes = new Set<number>();
    for (const s of lines.get(lineKey(true, p.y)) ?? []) {
      if (p.x < s.lo - .5 || p.x > s.hi + .5) continue;
      if (p.x < s.hi - .5) ways |= 1;
      if (p.x > s.lo + .5) ways |= 2;
      routes.add(s.r);
    }
    for (const s of lines.get(lineKey(false, p.x)) ?? []) {
      if (p.y < s.lo - .5 || p.y > s.hi + .5) continue;
      if (p.y < s.hi - .5) ways |= 4;
      if (p.y > s.lo + .5) ways |= 8;
      routes.add(s.r);
    }
    out.set(k, { p, ways, routes });
  }
  return out;
}
const wayCount = (ways: number) => (ways & 1) + (ways >> 1 & 1) + (ways >> 2 & 1) + (ways >> 3 & 1);

interface InkRoute { src: string; target: string; points: readonly RoutePoint[] }
/**
 * Follows the ink of `routes` the way each line runs and returns every `src\ntarget` pair a reader can trace,
 * with the jumps and four-way joins the drawing needs.
 */
function readInk(routes: readonly InkRoute[]) {
  // Points are half-unit grid numbers, so a pair packs into one exact number.
  const twice = (v: number) => Math.round(v * 2);
  const at = (x: number, y: number) => (twice(x) + 4194304) * 8388608 + twice(y) + 4194304;
  const pieces = piecesOf(routes);
  const corners = new Set<number>(), cornerRows = new Map<number, number[]>(), cornerCols = new Map<number, number[]>();
  for (const route of routes) for (const p of route.points) {
    const k = at(p.x, p.y);
    if (corners.has(k)) continue;
    corners.add(k);
    const row = cornerRows.get(twice(p.y)); if (row) row.push(p.x); else cornerRows.set(twice(p.y), [p.x]);
    const col = cornerCols.get(twice(p.x)); if (col) col.push(p.y); else cornerCols.set(twice(p.x), [p.y]);
  }
  // Stops along each piece: its ends, any route's corner on it, and where a perpendicular piece meets it.
  const stops: number[][] = pieces.map(s => {
    const list = [s.h ? s.a.x : s.a.y, s.h ? s.b.x : s.b.y];
    for (const v of (s.h ? cornerRows : cornerCols).get(twice(s.c)) ?? []) if (v > s.lo - .5 && v < s.hi + .5) list.push(v);
    return list;
  });
  let hops = 0;
  const hopSeen = new Set<number>();
  for (let i = 0; i < pieces.length; i++) {
    const h = pieces[i];
    if (!h.h) continue;
    for (let j = 0; j < pieces.length; j++) {
      const v = pieces[j];
      if (v.h || v.c < h.lo - .5 || v.c > h.hi + .5 || h.c < v.lo - .5 || h.c > v.hi + .5) continue;
      stops[i].push(v.c); stops[j].push(h.c);
      const k = at(v.c, h.c);
      if (v.r !== h.r && !corners.has(k) && v.c > h.lo + .5 && v.c < h.hi - .5 && h.c > v.lo + .5 && h.c < v.hi - .5 && !hopSeen.has(k)) { hopSeen.add(k); hops++; }
    }
  }
  // Line runs from each stop to the next along the piece; where nothing turns, lines pass each other by.
  const ids = new Map<number, number>(), next: number[][] = [];
  const shared = (k: number) => { let id = ids.get(k); if (id === undefined) { id = next.length; next.push([]); ids.set(k, id); } return id; };
  pieces.forEach((s, i) => {
    const forward = s.h ? s.b.x > s.a.x : s.b.y > s.a.y;
    const list = stops[i].sort((a, b) => forward ? a - b : b - a);
    let prev = -1, last = NaN;
    for (const v of list) {
      if (Math.abs(v - last) < .25) continue;
      last = v;
      const k = s.h ? at(v, s.c) : at(s.c, v);
      let id: number;
      if (v > s.lo + .5 && v < s.hi - .5 && !corners.has(k)) { id = next.length; next.push([]); } else id = shared(k);
      if (prev >= 0) next[prev].push(id);
      prev = id;
    }
  });
  const starts = new Map<number, Set<string>>(), ends = new Map<number, Set<string>>();
  for (const route of routes) {
    if (route.points.length < 2) continue;
    const a = route.points[0], b = route.points[route.points.length - 1];
    const ka = shared(at(a.x, a.y)), kb = shared(at(b.x, b.y));
    (starts.get(ka) ?? starts.set(ka, new Set()).get(ka)!).add(route.src);
    (ends.get(kb) ?? ends.set(kb, new Set()).get(kb)!).add(route.target);
  }
  const implied = new Set<string>(), visited = new Int32Array(next.length);
  let stamp = 0;
  for (const [start, sources] of starts) {
    stamp++;
    visited[start] = stamp;
    const queue = [start];
    while (queue.length) {
      for (const k of next[queue.pop()!]) {
        if (visited[k] === stamp) continue;
        visited[k] = stamp;
        const targets = ends.get(k);
        if (targets) for (const s of sources) for (const t of targets) implied.add(s + "\n" + t);
        if (!targets && !starts.has(k)) queue.push(k);
      }
    }
  }
  // Four ways of line at one corner: a join that reads like a crossing.
  const rows = new Map<number, Piece[]>(), cols = new Map<number, Piece[]>();
  for (const s of pieces) { const m = s.h ? rows : cols, k = twice(s.c); const list = m.get(k); if (list) list.push(s); else m.set(k, [s]); }
  let fourWay = 0;
  for (const [y2, xs] of cornerRows) for (const x of xs) {
    let ways = 0;
    for (const s of rows.get(y2) ?? []) if (x >= s.lo - .5 && x <= s.hi + .5) { if (x < s.hi - .5) ways |= 1; if (x > s.lo + .5) ways |= 2; }
    for (const s of cols.get(twice(x)) ?? []) { const y = y2 / 2; if (y >= s.lo - .5 && y <= s.hi + .5) { if (y < s.hi - .5) ways |= 4; if (y > s.lo + .5) ways |= 8; } }
    if (ways === 15) fourWay++;
  }
  return { implied, hops, fourWay };
}

// ---- Shared tracks across column gaps -----------------------------------------------------------

interface Candidate { e: number; src: string; source: string; target: string; from: RoutePoint; to: RoutePoint; lo: number; hi: number }

/**
 * Lays out the links that leave a node on its right and enter a node further right, with room for a vertical
 * between them. Each column gap gets as few vertical tracks as it can: links are grouped into blocks where every
 * outlet of the block links to every node of the block (one outlet fanning out, one node gathering, or a full
 * bus), and a grouping and track order is kept only if the finished drawing implies no link that does not exist.
 * Returns the points of every link it placed, by index into `edges`; the others are left to the grid router.
 */
function bundleRoutes(nodes: readonly FlowNode[], edges: readonly RouteEdge[], lookup: ReadonlyMap<string, FlowNode>, o: RouteOptions): Map<number, RoutePoint[]> {
  const m = o.margin, c = o.clearance;
  const boxes = nodes.map(n => ({ id: n.id, l: n.x - c, t: n.y - c, r: n.x + nodeWidth + c, b: n.y + nodeHeight(n) + c }));
  const blocked = (l: number, t: number, r: number, b: number, skip: Candidate) =>
    boxes.some(x => x.id !== skip.source && x.id !== skip.target && x.l < r && x.r > l && x.t < b && x.b > t);
  // Clear for any track between L and H: both rows and the whole band the vertical may use.
  const clear = (k: Candidate, L: number, H: number) => {
    const top = Math.min(k.from.y, k.to.y), bottom = Math.max(k.from.y, k.to.y);
    return !blocked(k.from.x, k.from.y, H, k.from.y, k) && !blocked(L, k.to.y, k.to.x, k.to.y, k) && !blocked(L, top, H, bottom, k);
  };
  const candidates: Candidate[] = [];
  edges.forEach((edge, e) => {
    if (edge.port === "no" || edge.source === edge.target) return;
    const s = lookup.get(edge.source)!, t = lookup.get(edge.target)!;
    const from = portPoint(s, edge.port), to = portPoint(t, "in");
    if (to.x - m < from.x + m) return;
    candidates.push({ e, src: edge.source + "\n" + edge.port, source: edge.source, target: edge.target, from, to, lo: from.x + m, hi: to.x - m });
  });
  // Short links claim their gap first; a longer link joins the gap where it keeps the most room.
  const channels: { L: number; H: number; members: Candidate[] }[] = [];
  for (const k of [...candidates].sort((a, b) => (a.hi - a.lo) - (b.hi - b.lo) || a.lo - b.lo || a.e - b.e)) {
    const options = channels.map(ch => ({ ch, L: Math.max(ch.L, k.lo), H: Math.min(ch.H, k.hi) })).filter(x => x.H >= x.L)
      .sort((a, b) => (b.H - b.L) - (a.H - a.L));
    const fit = options.find(x => clear(k, x.L, x.H));
    if (fit) { fit.ch.L = fit.L; fit.ch.H = fit.H; fit.ch.members.push(k); }
    else if (clear(k, k.lo, k.hi)) channels.push({ L: k.lo, H: k.hi, members: [k] });
  }
  const real = new Set(edges.map(e => e.source + "\n" + e.port + "\n" + e.target));
  const isReal = (pair: string) => real.has(pair);
  const placed = new Map<number, { points: RoutePoint[]; group: number; k: Candidate }>();
  let groupId = 0;
  for (const ch of channels) {
    // Links whose rows overlap or that share a node are laid out together; the rest of the gap is independent.
    const ms = ch.members, root = ms.map((_, i) => i);
    const find = (i: number) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
    const span = (k: Candidate) => [Math.min(k.from.y, k.to.y), Math.max(k.from.y, k.to.y)];
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
      const [a0, a1] = span(ms[i]), [b0, b1] = span(ms[j]);
      if (ms[i].src === ms[j].src || ms[i].target === ms[j].target || (a0 <= b1 + o.spacing && b0 <= a1 + o.spacing)) root[find(j)] = find(i);
    }
    const parts = new Map<number, Candidate[]>();
    ms.forEach((k, i) => { const r = find(i); const list = parts.get(r); if (list) list.push(k); else parts.set(r, [k]); });
    for (const part of parts.values()) {
      const layout = layoutGap(part, ch.L, ch.H, o, isReal);
      if (!layout) continue;
      const id = groupId++;
      for (const k of part) placed.set(k.e, { points: layout.get(k.e)!, group: id, k });
    }
  }
  // Gaps laid out one by one may still meet; drop any group whose lines join another's into a link that does not exist.
  for (;;) {
    const list = [...placed.values()];
    const wrong = [...readInk(list.map(p => ({ src: p.k.src, target: p.k.target, points: p.points }))).implied].filter(pair => !isReal(pair));
    if (!wrong.length) break;
    const bad = new Set<number>();
    for (const pair of wrong) {
      const cut = pair.lastIndexOf("\n"), src = pair.slice(0, cut), target = pair.slice(cut + 1);
      for (const p of list) if (p.k.src === src || p.k.target === target) bad.add(p.group);
    }
    for (const [e, p] of placed) if (bad.has(p.group)) placed.delete(e);
  }
  return new Map([...placed].map(([e, p]) => [e, p.points]));
}

/**
 * The fewest tracks, then the fewest jumps, for the links of one gap between L and H: tries blocks found greedily,
 * one track per outlet, one per target node and one per link, each in its best order. Null when none reads right.
 */
function layoutGap(part: readonly Candidate[], L: number, H: number, o: RouteOptions, isReal: (pair: string) => boolean): Map<number, RoutePoint[]> | null {
  const groupings: Candidate[][][] = [blocks(part), groupBy(part, k => k.src), groupBy(part, k => k.target), part.map(k => [k])];
  const seen = new Set<string>();
  let best: { total: number; routes: Map<number, RoutePoint[]> } | null = null;
  for (const groups of groupings) {
    const signature = groups.map(g => g.map(k => k.e).sort((a, b) => a - b).join(",")).sort().join("|");
    const k = groups.length;
    if (seen.has(signature) || (best && k * o.trackCost >= best.total)) continue;
    seen.add(signature);
    const step = k > 1 ? Math.min(o.trackSpacing, (H - L) / (k + 1)) : 0;
    if (k > 1 && step < 3) continue;
    const xs = Array.from({ length: k }, (_, i) => halfStep((L + H) / 2 + (i - (k - 1) / 2) * step));
    const build = (order: readonly number[]) => order.flatMap((g, i) => groups[g].map(c => ({ c, src: c.src, target: c.target,
      points: simplify([c.from, { x: xs[i], y: c.from.y }, { x: xs[i], y: c.to.y }, c.to]) })));
    const score = (order: readonly number[]) => {
      const ink = readInk(build(order));
      let wrong = 0;
      for (const pair of ink.implied) if (!isReal(pair)) wrong++;
      // Every link is as long in any order, so only what the eye has to untangle counts.
      return { wrong, value: wrong * 1e6 + ink.hops * 100 + ink.fourWay * 20 };
    };
    // Start from the order of the rows the tracks serve, then try every order when there are few.
    const mean = (g: readonly Candidate[], f: (c: Candidate) => number) => g.reduce((s, c) => s + f(c), 0) / g.length;
    let order = groups.map((_, i) => i).sort((a, b) => mean(groups[a], c => c.from.y) - mean(groups[b], c => c.from.y) || mean(groups[a], c => c.to.y) - mean(groups[b], c => c.to.y));
    let current = score(order);
    if (k > 1 && k <= 5) {
      const base = order.slice();
      const permute = (arr: number[], l: number) => {
        if (current.value === 0) return;
        if (l === arr.length) { const s = score(arr); if (s.value < current.value) { current = s; order = arr.slice(); } return; }
        for (let i = l; i < arr.length; i++) { [arr[l], arr[i]] = [arr[i], arr[l]]; permute(arr, l + 1); [arr[l], arr[i]] = [arr[i], arr[l]]; }
      };
      permute(base, 0);
    } else if (k > 5) {
      for (let round = 0, improved = current.value > 0; improved && round < k; round++) {
        improved = false;
        for (let i = 0; i + 1 < k; i++) {
          const swapped = order.slice(); [swapped[i], swapped[i + 1]] = [swapped[i + 1], swapped[i]];
          const s = score(swapped);
          if (s.value < current.value) { current = s; order = swapped; improved = true; }
        }
      }
    }
    if (current.wrong) continue;
    const total = k * o.trackCost + current.value;
    if (!best || total < best.total) best = { total, routes: new Map(build(order).map(r => [r.c.e, r.points])) };
  }
  return best?.routes ?? null;
}

function groupBy(part: readonly Candidate[], key: (k: Candidate) => string): Candidate[][] {
  const groups = new Map<string, Candidate[]>();
  for (const k of part) { const g = groups.get(key(k)); if (g) g.push(k); else groups.set(key(k), [k]); }
  return [...groups.values()];
}

/** Splits the links into complete blocks, taking the block with the most links first. */
function blocks(part: readonly Candidate[]): Candidate[][] {
  const left = new Set(part), out: Candidate[][] = [];
  while (left.size) {
    const bySrc = groupBy([...left], k => k.src);
    let pick: Candidate[] = bySrc.reduce((a, b) => b.length > a.length ? b : a);
    if (bySrc.length <= 12) {
      for (let mask = 1; mask < 1 << bySrc.length; mask++) {
        const chosen = bySrc.filter((_, i) => mask & (1 << i));
        let targets = new Set(chosen[0].map(k => k.target));
        for (const g of chosen.slice(1)) targets = new Set(g.filter(k => targets.has(k.target)).map(k => k.target));
        if (!targets.size) continue;
        const block = chosen.flatMap(g => g.filter(k => targets.has(k.target)));
        if (block.length > pick.length) pick = block;
      }
    }
    for (const k of pick) left.delete(k);
    out.push(pick);
  }
  return out;
}

/**
 * Routes every link of the graph at once, so lines avoid nodes and each other. The result is
 * deterministic: the same nodes always give the same routes. Every segment is horizontal or vertical.
 */
export function orthoRoutes(nodes: readonly FlowNode[], options: Partial<RouteOptions> = {}): Route[] {
  const o = { ...routeDefaults, ...options };
  const lookup = new Map(nodes.map(n => [n.id, n]));
  const edges = routeEdges(nodes).filter(e => lookup.has(e.target));
  if (!edges.length) return [];
  const bundled = bundleRoutes(nodes, edges, lookup, o);
  const tracks = new Set<number>();
  for (const P of bundled.values()) for (let i = 1; i < P.length; i++) if (P[i].x === P[i - 1].x) tracks.add(P[i].x);
  const grid = buildGrid(nodes, o, tracks);
  const { xs, ys, nx, ny, multH, multV, nearX, nearY } = grid;
  // A search state is a grid point and the direction it was entered from: 0 right, 1 left, 2 down, 3 up.
  const states = nx * ny * 4;
  const cost = new Float64Array(states), seen = new Int32Array(states), done = new Int32Array(states), parent = new Int32Array(states);
  let stamp = 0;
  const usageH: (number[] | undefined)[] = new Array(nx * ny), usageV: (number[] | undefined)[] = new Array(nx * ny);
  // Lines from the same outlet or into the same target may share a track without counting as overlap.
  // Laid-out shared tracks are final: the grid router keeps off them and crosses them where it must.
  const laid = new Uint8Array(edges.length), outlet = new Int32Array(edges.length), inlet = new Int32Array(edges.length);
  const outlets = new Map<string, number>(), inlets = new Map<string, number>();
  edges.forEach((e, i) => {
    laid[i] = bundled.has(i) ? 1 : 0;
    const k = e.source + "\n" + e.port;
    outlet[i] = outlets.get(k) ?? outlets.set(k, outlets.size).size - 1;
    inlet[i] = inlets.get(e.target) ?? inlets.set(e.target, inlets.size).size - 1;
  });
  const compatible = (a: number, b: number) => a === b || (!laid[a] && !laid[b] && (outlet[a] === outlet[b] || inlet[a] === inlet[b]));
  const usageFactor = (users: number[] | undefined, self: number) => {
    if (!users) return 1;
    let shared = false;
    // Running along a shared track joins it, so its lines would lead into this one: treat it like a node.
    for (const r of users) { if (r === self) continue; if (laid[r]) return o.obstacleCost; if (!compatible(r, self)) return 1 + o.overlapCost; shared = true; }
    return shared ? o.shareDiscount : 1;
  };
  const crowdAt = (horizontal: boolean, px: number, py: number, self: number) => {
    let count = 0;
    if (horizontal) { for (const k of nearY[py]) { const users = usageH[k * nx + px]; if (users) for (const r of users) if (!compatible(r, self)) count++; } }
    else { for (const k of nearX[px]) { const users = usageV[py * nx + k]; if (users) for (const r of users) if (!compatible(r, self)) count++; } }
    return count ? 1 + o.crowdCost * count : 1;
  };
  const crossingAt = (px: number, py: number, horizontal: boolean, self: number) => {
    let a: number[] | undefined, b: number[] | undefined;
    if (horizontal) { if (py === 0 || py === ny - 1) return 0; a = usageV[(py - 1) * nx + px]; b = usageV[py * nx + px]; }
    else { if (px === 0 || px === nx - 1) return 0; a = usageH[py * nx + px - 1]; b = usageH[py * nx + px]; }
    if (!a || !b) return 0;
    for (const r of a) if (r !== self && !compatible(r, self) && b.includes(r)) return o.crossCost;
    return 0;
  };
  // Passing through a point, entering in direction `d` and leaving in `nd`, where an unrelated line turns or where
  // this line turns on an unrelated one: the two would join there. Shared edges and straight crossings cost elsewhere.
  // The stub points beside the ports count too: a line that starts or ends there would join any unrelated line passing.
  const stubs = new Map<number, number[]>(), hasStub = new Uint8Array(nx * ny);
  const joins = (list: number[], self: number, inEdge: number[] | undefined, outEdge: number[] | undefined, across: number[] | undefined, across2: number[] | undefined) => {
    for (const r of list) {
      if (r === self || compatible(r, self) || inEdge?.includes(r) || outEdge?.includes(r)) continue;
      if (!(across?.includes(r) && across2?.includes(r))) return true;
    }
    return false;
  };
  const touchAt = (px: number, py: number, d: number, nd: number, self: number) => {
    const p = py * nx + px;
    if (hasStub[p]) for (const r of stubs.get(p)!) if (r !== self && !compatible(r, self)) return o.touchCost;
    const R = px < nx - 1 ? usageH[p] : undefined, L = px > 0 ? usageH[p - 1] : undefined;
    const D = py < ny - 1 ? usageV[p] : undefined, U = py > 0 ? usageV[p - nx] : undefined;
    if (!R && !L && !D && !U) return 0;
    const inEdge = d === 0 ? L : d === 1 ? R : d === 2 ? U : D, outEdge = nd === 0 ? R : nd === 1 ? L : nd === 2 ? D : U;
    // Going straight past a line that also goes straight is a crossing, not a join.
    const a1 = d !== nd ? undefined : d < 2 ? D : R, a2 = d !== nd ? undefined : d < 2 ? U : L;
    if ((R && joins(R, self, inEdge, outEdge, a1, a2)) || (L && joins(L, self, inEdge, outEdge, a1, a2)) ||
      (D && joins(D, self, inEdge, outEdge, a1, a2)) || (U && joins(U, self, inEdge, outEdge, a1, a2))) return o.touchCost;
    return 0;
  };

  function search(self: number, src: number, sdir: number, dst: number): number[] | null {
    stamp++;
    const heap = new Heap();
    const tx = xs[dst % nx], ty = ys[(dst / nx) | 0];
    const start = src * 4 + sdir;
    cost[start] = 0; seen[start] = stamp; parent[start] = -1;
    heap.push(Math.abs(xs[src % nx] - tx) + Math.abs(ys[(src / nx) | 0] - ty), start);
    const goal = dst * 4;
    while (heap.size) {
      const s = heap.pop();
      if (done[s] === stamp) continue;
      done[s] = stamp;
      if (s === goal) break;
      const p = s >> 2, d = s & 3, px = p % nx, py = (p / nx) | 0, gs = cost[s];
      if (p === dst) {
        // At the stub before the input but facing the wrong way: turn here and enter from the left.
        const next = gs + o.bendCost;
        if (seen[goal] !== stamp || next < cost[goal]) { seen[goal] = stamp; cost[goal] = next; parent[goal] = s; heap.push(next, goal); }
        continue;
      }
      for (let nd = 0; nd < 4; nd++) {
        if (nd === (d ^ 1)) continue;
        let qx = px, qy = py, e: number, len: number, mult: number, users: number[] | undefined;
        if (nd === 0) { if (px >= nx - 1) continue; qx++; e = py * nx + px; len = xs[qx] - xs[px]; mult = multH[e]; users = usageH[e]; }
        else if (nd === 1) { if (px <= 0) continue; qx--; e = py * nx + qx; len = xs[px] - xs[qx]; mult = multH[e]; users = usageH[e]; }
        else if (nd === 2) { if (py >= ny - 1) continue; qy++; e = py * nx + px; len = ys[qy] - ys[py]; mult = multV[e]; users = usageV[e]; }
        else { if (py <= 0) continue; qy--; e = qy * nx + px; len = ys[py] - ys[qy]; mult = multV[e]; users = usageV[e]; }
        const q = qy * nx + qx, ns = q * 4 + nd;
        if (done[ns] === stamp) continue;
        const ex = nd === 1 ? qx : px, ey = nd === 3 ? qy : py;
        const next = gs + len * mult * usageFactor(users, self) * crowdAt(nd < 2, ex, ey, self) + (nd !== d ? o.bendCost : 0) + crossingAt(qx, qy, nd < 2, self) + touchAt(px, py, d, nd, self);
        if (seen[ns] !== stamp || next < cost[ns]) {
          seen[ns] = stamp; cost[ns] = next; parent[ns] = s;
          heap.push(next + Math.abs(xs[qx] - tx) + Math.abs(ys[qy] - ty), ns);
        }
      }
    }
    if (done[goal] !== stamp) return null;
    const cells: number[] = [];
    for (let s = goal; s !== -1; s = parent[s]) { const p = s >> 2; if (cells[cells.length - 1] !== p) cells.push(p); }
    return cells.reverse();
  }
  const use = (cells: readonly number[], r: number, add: boolean) => {
    for (let i = 1; i < cells.length; i++) {
      const a = cells[i - 1], b = cells[i], ax = a % nx, ay = (a / nx) | 0, bx = b % nx, by = (b / nx) | 0;
      const list = ay === by ? usageH : usageV;
      const e = ay === by ? ay * nx + Math.min(ax, bx) : Math.min(ay, by) * nx + ax;
      if (add) (list[e] ??= []).push(r);
      else if (list[e]) list[e] = list[e]!.filter(x => x !== r);
    }
  };
  const ends = edges.map(edge => {
    const s = lookup.get(edge.source)!, t = lookup.get(edge.target)!, m = o.margin;
    const from = portPoint(s, edge.port), to = portPoint(t, "in");
    const stubOut = edge.port === "no" ? { x: from.x, y: from.y + m } : { x: from.x + m, y: from.y };
    const stubIn = { x: to.x - m, y: to.y };
    return { from, to, src: grid.index(stubOut.x, stubOut.y), dst: grid.index(stubIn.x, stubIn.y), sdir: edge.port === "no" ? 2 : 0 };
  });
  ends.forEach((e, r) => { for (const cell of [e.src, e.dst]) { hasStub[cell] = 1; const list = stubs.get(cell); if (list) list.push(r); else stubs.set(cell, [r]); } });
  const cellsOf: number[][] = new Array(edges.length);
  for (const [r, P] of bundled) {
    // Occupy what the grid search would have covered: from the stub after the outlet to the stub before the input.
    const way = P.map(p => ({ ...p }));
    way[0].x += o.margin; way[way.length - 1].x -= o.margin;
    const cells: number[] = [];
    for (let i = 1; i < way.length; i++) {
      const i0 = lowerBound(xs, way[i - 1].x), i1 = lowerBound(xs, way[i].x), j0 = lowerBound(ys, way[i - 1].y), j1 = lowerBound(ys, way[i].y);
      if (j0 === j1) for (let x = i0; ; x += Math.sign(i1 - i0)) { cells.push(j0 * nx + x); if (x === i1) break; }
      else for (let y = j0; ; y += Math.sign(j1 - j0)) { cells.push(y * nx + i0); if (y === j1) break; }
    }
    cellsOf[r] = cells.filter((cell, i) => cell !== cells[i - 1]);
    use(cellsOf[r], r, true);
  }
  // Forward lines before return lines, short before long: the trunk takes its place first and returns go around it.
  const order = edges.map((_, i) => i).filter(i => !bundled.has(i)).sort((a, b) => {
    const ea = ends[a], eb = ends[b];
    const backA = ea.to.x <= ea.from.x ? 1 : 0, backB = eb.to.x <= eb.from.x ? 1 : 0;
    if (backA !== backB) return backA - backB;
    return (Math.abs(ea.to.x - ea.from.x) + Math.abs(ea.to.y - ea.from.y)) - (Math.abs(eb.to.x - eb.from.x) + Math.abs(eb.to.y - eb.from.y));
  });
  for (let pass = 0; pass < Math.max(1, o.passes); pass++) {
    for (const r of order) {
      if (cellsOf[r]) use(cellsOf[r], r, false);
      const e = ends[r];
      cellsOf[r] = search(r, e.src, e.sdir, e.dst) ?? [e.src, e.dst];
      use(cellsOf[r], r, true);
    }
  }
  const routes: Route[] = edges.map((edge, r) => {
    const laid = bundled.get(r);
    if (laid) return { ...edge, points: laid.map(p => ({ ...p })) };
    const e = ends[r];
    return { ...edge, points: simplify([e.from, ...cellsOf[r].map(c => ({ x: xs[c % nx], y: ys[(c / nx) | 0] })), e.to]) };
  });
  const frozen = new Set(bundled.keys());
  nudge(routes, nodes, o, true, compatible, frozen);
  nudge(routes, nodes, o, false, compatible, frozen);
  for (const route of routes) route.points = simplify(route.points);
  return routes;
}

interface Segment { r: number; j: number; c: number; lo: number; hi: number; fixed: boolean; dLo: number; dHi: number; low: number; high: number; narrow: boolean }

// Overlapping segments in one channel become parallel tracks, ordered so their bends cross as little as possible.
function nudge(routes: Route[], nodes: readonly FlowNode[], o: RouteOptions, vertical: boolean, compatible: (a: number, b: number) => boolean, frozen: ReadonlySet<number> = new Set()) {
  const boxes = nodes.map(n => ({ l: n.x, t: n.y, r: n.x + nodeWidth, b: n.y + nodeHeight(n) }));
  // Shared tracks stay where they are, and other lines keep the clearance from them that they keep from nodes.
  for (const s of piecesOf(routes.filter((_, r) => frozen.has(r)))) boxes.push({ l: Math.min(s.a.x, s.b.x), t: Math.min(s.a.y, s.b.y), r: Math.max(s.a.x, s.b.x), b: Math.max(s.a.y, s.b.y) });
  const segs: Segment[] = [];
  routes.forEach((route, r) => {
    if (frozen.has(r)) return;
    const P = route.points;
    for (let j = 0; j < P.length - 1; j++) {
      const a = P[j], b = P[j + 1];
      const isV = Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) > 1e-6;
      const isH = Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.x - b.x) > 1e-6;
      if (vertical ? !isV : !isH) continue;
      const c = vertical ? a.x : a.y;
      const av = vertical ? a.y : a.x, bv = vertical ? b.y : b.x;
      const loIdx = av <= bv ? j : j + 1, hiIdx = loIdx === j ? j + 1 : j;
      // Which side the route turns to at each end of the segment.
      const turn = (pi: number) => {
        const q = pi === j ? P[j - 1] : P[j + 2];
        return q ? Math.sign((vertical ? q.x : q.y) - c) : 0;
      };
      const s: Segment = { r, j, c, lo: Math.min(av, bv), hi: Math.max(av, bv), fixed: j === 0 || j === P.length - 2,
        dLo: turn(loIdx), dHi: turn(hiIdx), low: -Infinity, high: Infinity, narrow: false };
      for (const box of boxes) {
        const blo = vertical ? box.t : box.l, bhi = vertical ? box.b : box.r;
        if (blo - o.clearance > s.hi || bhi + o.clearance < s.lo) continue;
        const nearSide = vertical ? box.l : box.t, farSide = vertical ? box.r : box.b;
        if (farSide <= c) s.low = Math.max(s.low, farSide + o.clearance);
        else if (nearSide >= c) s.high = Math.min(s.high, nearSide - o.clearance);
      }
      s.narrow = isFinite(s.low) && isFinite(s.high) && s.high - s.low <= o.centerWidth && s.high >= s.low;
      segs.push(s);
    }
  });
  const n = segs.length;
  const root = segs.map((_, i) => i);
  const find = (i: number) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  const overlaps: [number, number][] = [];
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const s = segs[a], t = segs[b];
    if (s.lo > t.hi || t.lo > s.hi) continue;
    const close = Math.abs(s.c - t.c) < o.spacing - 1e-6;
    const sameChannel = s.narrow && t.narrow && t.c >= s.low && t.c <= s.high && s.c >= t.low && s.c <= t.high;
    if (!close && !sameChannel) continue;
    const ra = find(a), rb = find(b);
    if (ra !== rb) root[rb] = ra;
    overlaps.push([a, b]);
  }
  const clusters = new Map<number, number[]>();
  for (let i = 0; i < n; i++) { const k = find(i); const list = clusters.get(k); if (list) list.push(i); else clusters.set(k, [i]); }
  // How many crossings the turns at both ends cause when `a` sits on the lower-coordinate side of `b`.
  const pairCost = (a: Segment, b: Segment) => {
    let k = 0;
    if (a.lo < b.lo) { if (b.dLo === -1) k++; } else if (a.lo > b.lo) { if (a.dLo === 1) k++; } else if (a.dLo === 1 && b.dLo === -1) k++;
    if (a.hi > b.hi) { if (b.dHi === -1) k++; } else if (a.hi < b.hi) { if (a.dHi === 1) k++; } else if (a.dHi === 1 && b.dHi === -1) k++;
    return k;
  };
  const overlapSet = new Set(overlaps.map(([a, b]) => a * n + b));
  const related = (a: number, b: number) => overlapSet.has(Math.min(a, b) * n + Math.max(a, b));
  const shared = (p: [number, number]) => Math.min(segs[p[0]].hi, segs[p[1]].hi) - Math.max(segs[p[0]].lo, segs[p[1]].lo);
  for (const members of clusters.values()) {
    // Related segments share one track, but two groups merge only when no member of one conflicts with a member
    // of the other, so unrelated lines are never chained together.
    const groupOf = new Map(members.map(i => [i, [i]]));
    const memberSet = new Set(members);
    const pairs = overlaps.filter(([a, b]) => memberSet.has(a) && compatible(segs[a].r, segs[b].r)).sort((p, q) => shared(q) - shared(p));
    for (const [a, b] of pairs) {
      const A = groupOf.get(a)!, B = groupOf.get(b)!;
      if (A === B) continue;
      let ok = true;
      for (const x of A) { for (const y of B) if (related(x, y) && !compatible(segs[x].r, segs[y].r)) { ok = false; break; } if (!ok) break; }
      if (!ok) continue;
      for (const y of B) { A.push(y); groupOf.set(y, A); }
    }
    const classes = [...new Set(groupOf.values())].map(ids => {
      const ss = ids.map(i => segs[i]);
      const fixedSeg = ss.find(s => s.fixed);
      const weight = ss.reduce((sum, s) => sum + (s.hi - s.lo), 0) || 1;
      return { ids, low: Math.max(...ss.map(s => s.low)), high: Math.min(...ss.map(s => s.high)),
        c: ss.reduce((sum, s) => sum + s.c * (s.hi - s.lo), 0) / weight, fixed: !!fixedSeg, fixedC: fixedSeg ? fixedSeg.c : 0 };
    });
    const k = classes.length;
    if (k === 1 && (classes[0].fixed || !classes[0].ids.some(i => segs[i].narrow))) continue;
    const C = classes.map(A => classes.map(B => {
      if (A === B) return 0;
      let sum = 0;
      for (const i of A.ids) for (const j of B.ids) if (related(i, j)) sum += pairCost(segs[i], segs[j]);
      return sum;
    }));
    let order = classes.map((_, i) => i).sort((a, b) => classes[a].c - classes[b].c);
    const costOf = (ord: number[]) => { let s = 0; for (let i = 0; i < ord.length; i++) for (let j = i + 1; j < ord.length; j++) s += C[ord[i]][ord[j]]; return s; };
    if (k > 1 && k <= 6) {
      let best = order.slice(), bestCost = costOf(order);
      const permute = (arr: number[], l: number) => {
        if (l === arr.length) { const value = costOf(arr); if (value < bestCost) { bestCost = value; best = arr.slice(); } return; }
        for (let i = l; i < arr.length; i++) { [arr[l], arr[i]] = [arr[i], arr[l]]; permute(arr, l + 1); [arr[l], arr[i]] = [arr[i], arr[l]]; }
      };
      permute(order.slice(), 0);
      order = best;
    } else if (k > 6) {
      // Insert each track where it costs least, then keep moving single tracks to their best place until nothing improves.
      const insertCost = (ord: number[], ci: number, at: number) => { let value = 0; for (let i = 0; i < ord.length; i++) value += i < at ? C[ord[i]][ci] : C[ci][ord[i]]; return value; };
      let ord: number[] = [];
      for (const ci of order) {
        let bestAt = ord.length, bestValue = Infinity;
        for (let at = 0; at <= ord.length; at++) { const value = insertCost(ord, ci, at); if (value < bestValue) { bestValue = value; bestAt = at; } }
        ord.splice(bestAt, 0, ci);
      }
      for (let round = 0, improved = true; improved && round < 20; round++) {
        improved = false;
        for (let i = 0; i < k; i++) {
          const ci = ord[i], rest = ord.slice(0, i).concat(ord.slice(i + 1));
          let bestAt = i, bestValue = insertCost(rest, ci, i);
          for (let at = 0; at <= rest.length; at++) { const value = insertCost(rest, ci, at); if (value < bestValue) { bestValue = value; bestAt = at; } }
          if (bestAt !== i) { rest.splice(bestAt, 0, ci); ord = rest; improved = true; }
        }
      }
      order = ord;
    }
    const low = Math.max(...classes.map(cl => cl.low)), high = Math.min(...classes.map(cl => cl.high)), width = high - low;
    const narrow = isFinite(width) && width > 0 && width <= o.centerWidth;
    const step = isFinite(width) && width > 0 ? Math.max(Math.min(3, o.spacing), Math.min(o.spacing, width / (k + 1))) : o.spacing;
    const slack = step * (k + 1) > width ? o.clearance - 1 : 0;
    const anchors = order.flatMap((ci, i) => classes[ci].fixed ? [i] : []);
    let positions: number[];
    if (anchors.length) {
      // The segments at a port stay put and the others line up beside them, or share out the room between two of them.
      const at = (i: number) => classes[order[i]].fixedC;
      positions = order.map((ci, i) => {
        if (classes[ci].fixed) return classes[ci].fixedC;
        const left = anchors.filter(a => a < i).pop(), right = anchors.find(a => a > i);
        if (left !== undefined && right !== undefined && Math.abs(at(right) - at(left)) >= right - left) return at(left) + (at(right) - at(left)) * (i - left) / (right - left);
        return left !== undefined ? at(left) + (i - left) * step : at(right!) - (right! - i) * step;
      });
    } else {
      const mid = narrow ? (low + high) / 2 : order.reduce((sum, ci) => sum + classes[ci].c, 0) / k;
      positions = order.map((_, i) => mid + (i - (k - 1) / 2) * step);
    }
    order.forEach((ci, i) => {
      const cl = classes[ci];
      let p = positions[i];
      if (!cl.fixed) p = cl.low - slack <= cl.high + slack ? Math.min(cl.high + slack, Math.max(cl.low - slack, p)) : cl.c;
      p = Math.round(p * 2) / 2;
      for (const id of cl.ids) {
        const s = segs[id];
        if (s.fixed) continue;
        const P = routes[s.r].points;
        if (vertical) { P[s.j].x = p; P[s.j + 1].x = p; } else { P[s.j].y = p; P[s.j + 1].y = p; }
      }
    });
  }
}

/**
 * One arrow per route, on the last stretch before its target that no line to another target runs along, cut where
 * other lines meet or cross it, at the middle of that stretch. Lines that merge into one input end on the same
 * stretch and so share one arrow, and a track shared by several targets carries none.
 */
export function placeArrows(routes: readonly { points: readonly RoutePoint[]; target?: string }[]): (Arrow | null)[] {
  type Piece = { r: number; a: RoutePoint; b: RoutePoint };
  const segsOf: Piece[][] = routes.map((route, r) => route.points.slice(1).map((b, i) => ({ r, a: route.points[i], b })));
  const all = segsOf.flat();
  const isV = (s: Piece) => Math.abs(s.a.x - s.b.x) < 0.5;
  return routes.map((route, r) => {
    const target = route.target;
    const stretches: { l: number; h: number; v: boolean; c: number; dir: number }[] = [];
    for (let i = segsOf[r].length - 1; i >= 0; i--) {
      const s = segsOf[r][i], v = isV(s), c = v ? s.a.x : s.a.y;
      const a0 = v ? s.a.y : s.a.x, b0 = v ? s.b.y : s.b.x, lo = Math.min(a0, b0), hi = Math.max(a0, b0);
      if (hi - lo < .5) continue;
      let free: [number, number][] = [[lo, hi]];
      const cuts: number[] = [];
      for (const t of all) {
        if (t.r === r) continue;
        const tv = isV(t);
        const tl = Math.min(tv ? t.a.y : t.a.x, tv ? t.b.y : t.b.x), th = Math.max(tv ? t.a.y : t.a.x, tv ? t.b.y : t.b.x);
        const tc = tv ? t.a.x : t.a.y;
        if (tv === v) {
          if (Math.abs(tc - c) > 0.5 || (target !== undefined && routes[t.r].target === target)) continue;
          free = free.flatMap(([l, h]) => th <= l || tl >= h ? [[l, h] as [number, number]] :
            ([[l, Math.max(l, tl)], [Math.min(h, th), h]] as [number, number][]).filter(([x, y]) => y - x > 0.5));
        } else if (tc > lo && tc < hi && c >= tl && c <= th) cuts.push(tc);
      }
      cuts.sort((x, y) => x - y);
      const dir = Math.sign(b0 - a0), pieces: [number, number][] = [];
      for (const [l, h] of free) {
        let from = l;
        for (const x of cuts) if (x > from + .5 && x < h - .5) { pieces.push([from, x]); from = x; }
        pieces.push([from, h]);
      }
      // Nearest the end of the segment first, so the stretches run from the target backwards.
      pieces.sort((p, q) => dir > 0 ? q[1] - p[1] : p[0] - q[0]);
      for (const [l, h] of pieces) stretches.push({ l, h, v, c, dir });
    }
    const arrowOn = (st: typeof stretches[number]): Arrow => {
      const pos = (st.l + st.h) / 2;
      return st.v ? { x: st.c, y: pos, dx: 0, dy: st.dir } : { x: pos, y: st.c, dx: st.dir, dy: 0 };
    };
    const last = stretches.find(st => st.h - st.l >= 32);
    if (last) return arrowOn(last);
    const longest = stretches.filter(st => st.h - st.l >= 18).sort((p, q) => (q.h - q.l) - (p.h - p.l))[0];
    return longest ? arrowOn(longest) : arrowAtMidpoint(route.points);
  });
}

/**
 * Where each horizontal segment crosses a vertical segment of another route, strictly inside both and where no
 * line turns or ends. Indexed by route, then by segment; vertical segments have no entries. The horizontal line
 * jumps there. Where a line does turn, the lines join instead, and a jump would say they do not.
 */
export function routeHops(routes: readonly { points: readonly RoutePoint[] }[]): number[][][] {
  const corners = cornersOf(routes);
  const vertical: { r: number; x: number; lo: number; hi: number }[] = [];
  routes.forEach((route, r) => route.points.slice(1).forEach((b, i) => {
    const a = route.points[i];
    if (Math.abs(a.x - b.x) < .5 && Math.abs(a.y - b.y) > .5) vertical.push({ r, x: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) });
  }));
  return routes.map((route, r) => route.points.slice(1).map((b, i) => {
    const a = route.points[i];
    if (Math.abs(a.y - b.y) > .5) return [];
    const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x), y = a.y;
    return [...new Set(vertical.filter(v => v.r !== r && v.x > lo + .5 && v.x < hi - .5 && y > v.lo + .5 && y < v.hi - .5 && !corners.has(pointKey(v.x, y))).map(v => v.x))];
  }));
}

/**
 * Every link a reader can trace by following the drawn lines from an outlet, the way they run, through joins
 * and over jumps, as `source\nport\ntarget`. A drawing reads right when this is exactly the set of links.
 */
export function tracedLinks(routes: readonly Route[]): Set<string> {
  return readInk(routes.map(r => ({ src: r.source + "\n" + r.port, target: r.target, points: r.points }))).implied;
}

/** Joins: points where three or four ways of line meet, with the routes that pass there. A dot tells a join from a crossing. */
export function routeJunctions(routes: readonly { points: readonly RoutePoint[] }[]): { x: number; y: number; routes: number[] }[] {
  const out: { x: number; y: number; routes: number[] }[] = [];
  for (const { p, ways, routes: through } of inkAtCorners(piecesOf(routes), cornersOf(routes)).values())
    if (wayCount(ways) >= 3) out.push({ x: p.x, y: p.y, routes: [...through].sort((a, b) => a - b) });
  return out;
}
