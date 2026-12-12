import { outputTargets, type FlowNode, type OutputPort } from "../shared/flow";
import { nodeHeight, nodeWidth } from "../shared/flow-layout";

/**
 * Orthogonal connector routing for Flow graphs, after Wybrow, Marriott and Stuckey,
 * "Orthogonal Connector Routing" (2009): a sparse grid around the nodes, A* with costs for
 * length, bends, crossings and overlaps, then nudging parallel segments apart inside each channel.
 * Written for Flow; the graph-routing lab measured it on the FYP and Umbra runs.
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
};
export type RouteOptions = typeof routeDefaults;

const ports = (n: FlowNode): OutputPort[] => n.kind === "agent" ? ["next"] : ["yes", "no"];
function portPoint(n: FlowNode, port: OutputPort | "in"): RoutePoint {
  const h = nodeHeight(n);
  if (port === "no") return { x: n.x + nodeWidth / 2, y: n.y + h };
  return { x: n.x + (port === "in" ? 0 : nodeWidth), y: n.y + h / 2 };
}
const distance = (a: RoutePoint, b: RoutePoint) => Math.hypot(a.x - b.x, a.y - b.y);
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
// a diamond's centre column and a frame around everything.
function buildGrid(nodes: readonly FlowNode[], o: RouteOptions) {
  const m = o.margin, xsSet = new Set<number>(), ysSet = new Set<number>();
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

/**
 * Routes every link of the graph at once, so lines avoid nodes and each other. The result is
 * deterministic: the same nodes always give the same routes. Every segment is horizontal or vertical.
 */
export function orthoRoutes(nodes: readonly FlowNode[], options: Partial<RouteOptions> = {}): Route[] {
  const o = { ...routeDefaults, ...options };
  const lookup = new Map(nodes.map(n => [n.id, n]));
  const edges = routeEdges(nodes).filter(e => lookup.has(e.target));
  if (!edges.length) return [];
  const grid = buildGrid(nodes, o);
  const { xs, ys, nx, ny, multH, multV, nearX, nearY } = grid;
  // A search state is a grid point and the direction it was entered from: 0 right, 1 left, 2 down, 3 up.
  const states = nx * ny * 4;
  const cost = new Float64Array(states), seen = new Int32Array(states), done = new Int32Array(states), parent = new Int32Array(states);
  let stamp = 0;
  const usageH: (number[] | undefined)[] = new Array(nx * ny), usageV: (number[] | undefined)[] = new Array(nx * ny);
  // Lines from the same outlet or into the same target may share a track without counting as overlap.
  const compatible = (a: number, b: number) => a === b ||
    (edges[a].source === edges[b].source && edges[a].port === edges[b].port) || edges[a].target === edges[b].target;
  const usageFactor = (users: number[] | undefined, self: number) => {
    if (!users) return 1;
    let shared = false;
    for (const r of users) { if (r === self) continue; if (!compatible(r, self)) return 1 + o.overlapCost; shared = true; }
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
        const next = gs + len * mult * usageFactor(users, self) * crowdAt(nd < 2, ex, ey, self) + (nd !== d ? o.bendCost : 0) + crossingAt(qx, qy, nd < 2, self);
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
  // Forward lines before return lines, short before long: the trunk takes its place first and returns go around it.
  const order = edges.map((_, i) => i).sort((a, b) => {
    const ea = ends[a], eb = ends[b];
    const backA = ea.to.x <= ea.from.x ? 1 : 0, backB = eb.to.x <= eb.from.x ? 1 : 0;
    if (backA !== backB) return backA - backB;
    return (Math.abs(ea.to.x - ea.from.x) + Math.abs(ea.to.y - ea.from.y)) - (Math.abs(eb.to.x - eb.from.x) + Math.abs(eb.to.y - eb.from.y));
  });
  const cellsOf: number[][] = new Array(edges.length);
  for (let pass = 0; pass < Math.max(1, o.passes); pass++) {
    for (const r of order) {
      if (cellsOf[r]) use(cellsOf[r], r, false);
      const e = ends[r];
      cellsOf[r] = search(r, e.src, e.sdir, e.dst) ?? [e.src, e.dst];
      use(cellsOf[r], r, true);
    }
  }
  const routes: Route[] = edges.map((edge, r) => {
    const e = ends[r];
    return { ...edge, points: simplify([e.from, ...cellsOf[r].map(c => ({ x: xs[c % nx], y: ys[(c / nx) | 0] })), e.to]) };
  });
  nudge(routes, nodes, o, true, compatible);
  nudge(routes, nodes, o, false, compatible);
  for (const route of routes) route.points = simplify(route.points);
  return routes;
}

interface Segment { r: number; j: number; c: number; lo: number; hi: number; fixed: boolean; dLo: number; dHi: number; low: number; high: number; narrow: boolean }

// Overlapping segments in one channel become parallel tracks, ordered so their bends cross as little as possible.
function nudge(routes: Route[], nodes: readonly FlowNode[], o: RouteOptions, vertical: boolean, compatible: (a: number, b: number) => boolean) {
  const boxes = nodes.map(n => ({ l: n.x, t: n.y, r: n.x + nodeWidth, b: n.y + nodeHeight(n) }));
  const segs: Segment[] = [];
  routes.forEach((route, r) => {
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
    const fixedAt = order.findIndex(ci => classes[ci].fixed);
    let positions: number[];
    if (fixedAt >= 0) {
      // The segments at a port stay put and the others line up beside them.
      const anchor = classes[order[fixedAt]].fixedC;
      positions = order.map((ci, i) => classes[ci].fixed ? classes[ci].fixedC : anchor + (i - fixedAt) * step);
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
 * One arrow per route, on a part that belongs to that route alone, near the middle of the route
 * and clear of crossings. A bundle of shared lines therefore does not carry a row of arrows.
 */
export function placeArrows(routes: readonly { points: readonly RoutePoint[] }[]): (Arrow | null)[] {
  type Piece = { r: number; a: RoutePoint; b: RoutePoint };
  const segsOf: Piece[][] = routes.map((route, r) => route.points.slice(1).map((b, i) => ({ r, a: route.points[i], b })));
  const all = segsOf.flat();
  const isV = (s: Piece) => Math.abs(s.a.x - s.b.x) < 0.5;
  return routes.map((route, r) => {
    const P = route.points;
    let total = 0; const at = [0];
    for (let i = 1; i < P.length; i++) { total += distance(P[i - 1], P[i]); at.push(total); }
    let best: Arrow | null = null, bestScore = Infinity;
    segsOf[r].forEach((s, i) => {
      const v = isV(s), c = v ? s.a.x : s.a.y;
      const a0 = v ? s.a.y : s.a.x, b0 = v ? s.b.y : s.b.x, lo = Math.min(a0, b0), hi = Math.max(a0, b0);
      let free: [number, number][] = [[lo, hi]];
      const crossings: number[] = [];
      for (const t of all) {
        if (t.r === r) continue;
        const tv = isV(t);
        const tl = Math.min(tv ? t.a.y : t.a.x, tv ? t.b.y : t.b.x), th = Math.max(tv ? t.a.y : t.a.x, tv ? t.b.y : t.b.x);
        const tc = tv ? t.a.x : t.a.y;
        if (tv === v) {
          if (Math.abs(tc - c) > 0.5) continue;
          free = free.flatMap(([l, h]) => th <= l || tl >= h ? [[l, h] as [number, number]] :
            ([[l, Math.max(l, tl)], [Math.min(h, th), h]] as [number, number][]).filter(([x, y]) => y - x > 0.5));
        } else if (tc > lo && tc < hi && c >= tl && c <= th) crossings.push(tc);
      }
      const dir = Math.sign(b0 - a0);
      for (const [l, h] of free) {
        if (h - l < 18) continue;
        for (let k = 1; k <= 7; k++) {
          const pos = l + (h - l) * k / 8;
          const gap = Math.min(pos - l, h - pos, ...crossings.map(x => Math.abs(x - pos)));
          if (gap < 7) continue;
          const along = at[i] + Math.abs(pos - a0);
          if (along < 16 || total - along < 16) continue;
          const score = Math.abs(along - total / 2) - Math.min(gap, 24) * 2;
          if (score < bestScore) { bestScore = score; best = v ? { x: c, y: pos, dx: 0, dy: dir } : { x: pos, y: c, dx: dir, dy: 0 }; }
        }
      }
    });
    return best ?? arrowAtMidpoint(P);
  });
}

/**
 * Where each horizontal segment crosses a vertical segment of another route, strictly inside both.
 * Indexed by route, then by segment; vertical segments have no entries. The horizontal line jumps there.
 */
export function routeHops(routes: readonly { points: readonly RoutePoint[] }[]): number[][][] {
  const vertical: { r: number; x: number; lo: number; hi: number }[] = [];
  routes.forEach((route, r) => route.points.slice(1).forEach((b, i) => {
    const a = route.points[i];
    if (Math.abs(a.x - b.x) < .5 && Math.abs(a.y - b.y) > .5) vertical.push({ r, x: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) });
  }));
  return routes.map((route, r) => route.points.slice(1).map((b, i) => {
    const a = route.points[i];
    if (Math.abs(a.y - b.y) > .5) return [];
    const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x), y = a.y;
    return vertical.filter(v => v.r !== r && v.x > lo + .5 && v.x < hi - .5 && y > v.lo + .5 && y < v.hi - .5).map(v => v.x);
  }));
}
