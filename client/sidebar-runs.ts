import type { WorkspaceIndicator } from "@getpaseo/plugin";
import type { Badge, RunSummary } from "../shared/flow";
import { sidebarFlowState } from "./agents";
import { relaySessions } from "./relay-sessions";
import type { RowState, RowStatus } from "./sidebar-status";
import { tr } from "./i18n";

/**
 * A workspace as the sidebar sorts it. `hostId` and `id` match the workspace named by a Flow badge; `order` ranks it by
 * when it entered its status, newest first.
 */
export type RunGroupWorkspace = { key: string; hostId: string; id: string; status: WorkspaceIndicator; order: number };
export type RunGroupRow = { key: string; status: RowStatus; order: number; badge?: Badge; flowState?: RowState; relay?: Badge[];
  /** On the row of the run's 领航员: the run's name, and what the host says about 领航员. */
  navigator?: { run: string } & Omit<NonNullable<RunSummary["navigator"]>, "workspace"> };
export type RunGroup = {
  key: string; title: string; host?: string; run?: RunSummary; rows: RunGroupRow[];
  /** Every node has finished: the group sinks and starts folded. */
  finished: boolean;
  other?: true;
};

export const otherGroupKey = "other";
export const maxGroupRows = 7;
const rank: Record<RowStatus, number> = { needs_input: 0, failed: 1, attention: 2, running: 3, waiting: 3, pending: 4, idle: 5, done: 5 };
const finishedRank = rank.done;
// 领航员 is no task. Its session starts and ends a check every so often, and only one that needs you moves its row or its group.
const aside = (r: Pick<RunGroupRow, "status" | "navigator">) => r.navigator !== undefined && rank[r.status] > rank.failed;
// An idle Flow workspace is not over: its node has not delivered, or the run may come back to it. It ranks with work not yet started.
const rowRank = (r: Pick<RunGroupRow, "status" | "badge" | "navigator">) =>
  aside(r) ? rank.pending + .5 : r.status === "idle" && r.badge ? rank.pending : rank[r.status];
const time = (date?: string | null) => date ? Date.parse(date) || 0 : 0;
const place = (host: string, id: string) => JSON.stringify([host, id]);
const byUrgency = (a: RunGroupRow, b: RunGroupRow) => rowRank(a) - rowRank(b) || a.order - b.order || a.key.localeCompare(b.key);
const urgency = (group: RunGroup) => {
  const rows = Math.min(finishedRank, ...group.rows.filter(r => !aside(r)).map(rowRank));
  // An active run is not over, even when what it waits for has no row of its own, such as an outside event.
  return rows === finishedRank && group.run?.status === "active" ? rank.running : rows;
};
const latest = (group: RunGroup) => Math.min(Infinity, ...group.rows.filter(r => !aside(r)).map(r => r.order));

/**
 * One group per Flow run, then 「其他工作区」. A workspace joins the run of its most urgent node, and a relay stands at its
 * latest session. The host decides when a run is done with a workspace (`pendingArchive`). From then on, once its last
 * delivery was viewed, it is 待归档 and shows only while 「显示待归档工作区」 is on. There are no exceptions to that here.
 * The run's 领航员 stands after its open nodes until the run ends. A run left with no rows keeps only its title.
 */
export function sidebarRunGroups(workspaces: readonly RunGroupWorkspace[],
  badges: readonly { host: string; badges: readonly Badge[] }[],
  indexes: readonly { host: string; runs: readonly RunSummary[] }[],
  options: { titleOnly?: boolean; archive?: boolean } = {}): RunGroup[] {
  // A run shared by several hosts is one group under the host that started it, opened from that host's copy when it's here.
  const summaries = new Map<string, { host: string; run: RunSummary }>();
  const shared = new Map<string, string>();
  for (const { host, runs } of indexes) for (const run of runs) {
    const home = run.replica?.home ?? host, key = place(home, run.id);
    if (run.replica) shared.set(place(host, run.id), home);
    if (!summaries.has(key) || host === home) summaries.set(key, { host, run });
  }
  const flows = new Map<string, { badge: Badge; state: RowState; run: string; host: string; list: readonly Badge[] }>();
  const hidden = new Set<string>(), navigators = new Map<string, { group: string; host: string; run: RunSummary }>();
  for (const { host, runs } of indexes) for (const run of runs) if (run.navigator) {
    const workspace = place(host, run.navigator.workspace);
    if (run.status === "closed") hidden.add(workspace); else navigators.set(workspace, { group: place(run.replica?.home ?? host, run.id), host, run });
  }
  for (const { host, badges: list } of badges) for (const badge of list) {
    const home = shared.get(place(host, badge.run));
    const workspace = place(host, badge.workspace), run = place(badge.originHost ?? home ?? host, badge.run);
    const origin = home ? summaries.get(run)?.host ?? host : badge.originHost ?? host;
    const state = sidebarFlowState(badge), status = summaries.get(run)?.run.status;
    // ownWorkspace belongs to one session. createdFor also covers worktrees and is present on every relay badge.
    if (badge.ownWorkspace || badge.createdFor !== undefined) hidden.add(workspace);
    if (status === "closed" || badge.pendingArchive && !badge.unviewed && !options.archive) continue;
    const current = flows.get(workspace);
    const ahead = !current ? -1 : rowRank({ status: state.status, badge }) - rowRank({ status: current.state.status, badge: current.badge })
      || (current.badge.relay?.position ?? 0) - (badge.relay?.position ?? 0);
    if (ahead < 0) flows.set(workspace, { badge, state, run, host: origin, list });
  }
  const groups = new Map<string, RunGroup>();
  const other: RunGroupRow[] = [];
  function groupOf(key: string, title: string, host: string) {
    let group = groups.get(key);
    if (!group) {
      const summary = summaries.get(key)?.run;
      groups.set(key, group = { key, title: summary?.name ?? title, host, run: summary, rows: [], finished: false });
    }
    return group;
  }
  for (const w of workspaces) {
    const at = place(w.hostId, w.id), flow = flows.get(at), watched = navigators.get(at);
    if (flow) {
      const relay = relaySessions(flow.list, flow.badge);
      groupOf(flow.run, flow.badge.tag, flow.host).rows.push({ key: w.key, status: flow.state.status, order: w.order, badge: flow.badge, flowState: flow.state,
        ...(relay.length > 1 && {relay}) });
    } else if (watched) {
      const { run } = watched, { workspace, ...seen } = run.navigator!;
      // Until you answer what its own session asks, it can't check.
      groupOf(watched.group, run.name, watched.host).rows.push({ key: w.key, status: w.status, order: w.order,
        navigator: { run: run.name, ...seen, ...(seen.status && w.status === "needs_input" && { status: "blocked" }) } });
    } else if (!hidden.has(at)) other.push({ key: w.key, status: w.status, order: w.order });
  }
  if (options.titleOnly !== false) for (const [key, { host, run }] of summaries) if (run.status !== "closed") groupOf(key, run.name, host);
  const runs = [...groups.values()];
  for (const group of runs) {
    group.rows.sort(byUrgency);
    group.finished = urgency(group) >= finishedRank;
  }
  // The same Flow running twice at once shows as two groups; the later one is 「#2」.
  const siblings = new Map<string, RunGroup[]>();
  for (const group of runs) if (group.run) {
    const flow = JSON.stringify([group.host, group.run.flow]);
    siblings.set(flow, [...siblings.get(flow) ?? [], group]);
  }
  for (const list of siblings.values()) if (list.length > 1) {
    list.sort((a, b) => time(a.run!.started) - time(b.run!.started) || a.key.localeCompare(b.key));
    list.forEach((group, i) => { if (i) group.title += " #" + (i + 1); });
  }
  runs.sort((a, b) => urgency(a) - urgency(b) || latest(a) - latest(b)
    || time(b.run?.started) - time(a.run?.started) || a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
  if (other.length) runs.push({ key: otherGroupKey, title: tr("其他工作区"), rows: other.sort(byUrgency), finished: false, other: true });
  return runs;
}

/**
 * The rows a group shows. Unfinished rows always show; finished rows fill the group up to seven and the rest wait
 * behind 「显示更多」. A folded group shows none, not even the open workspace.
 */
export function visibleGroupRows(rows: readonly RunGroupRow[], { collapsed, more, active }: { collapsed: boolean; more: boolean; active?: string }) {
  if (collapsed) return { rows: [], overflow: false };
  const open = rows.filter(r => rowRank(r) < finishedRank).length;
  const room = Math.max(0, maxGroupRows - open);
  const done = rows.length - open;
  if (done <= room) return { rows: [...rows], overflow: false };
  if (more) return { rows: [...rows], overflow: true };
  let left = room;
  return { rows: rows.filter(r => rowRank(r) < finishedRank || r.key === active || left-- > 0), overflow: true };
}
