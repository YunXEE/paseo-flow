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
export type RunGroupRow = { key: string; status: RowStatus; order: number; badge?: Badge; flowState?: RowState; relay?: Badge[] };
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
// A Flow node at work whose session went idle has not delivered. It ranks with work not yet started, never as finished.
const rowRank = (r: Pick<RunGroupRow, "status" | "badge">) => r.status === "idle" && r.badge?.phase === "running" ? rank.pending : rank[r.status];
const time = (date?: string | null) => date ? Date.parse(date) || 0 : 0;
const place = (host: string, id: string) => JSON.stringify([host, id]);
const byUrgency = (a: RunGroupRow, b: RunGroupRow) => rowRank(a) - rowRank(b) || a.order - b.order || a.key.localeCompare(b.key);
const urgency = (group: RunGroup) => {
  // A PR listener has no session row. A remaining worktree must not make its active run look finished.
  const active = group.run?.status === "active";
  if (!group.rows.length) return active ? rank.running : finishedRank;
  const watching = active && group.rows.some(row => row.badge?.pendingArchive && row.badge.createdFor !== undefined);
  return Math.min(watching ? rank.running : finishedRank, ...group.rows.map(rowRank));
};
const latest = (group: RunGroup) => Math.min(Infinity, ...group.rows.map(r => r.order));

/**
 * One group per Flow run, then 「其他工作区」. A workspace joins the run of its most urgent node. A node waiting to be
 * archived whose delivery was viewed leaves the sidebar, with the workspace Flow created for it, unless 「显示待归档工作区」
 * is on. A new Git worktree shared by relay sessions remains grouped while the run is active, even when its last
 * conversation is waiting for archive. A run left with no rows keeps only its title.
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
  type Match = { badge: Badge; state: RowState; run: string; host: string; list: readonly Badge[] };
  const flows = new Map<string, Match>(), worktrees = new Map<string, Match>();
  const hidden = new Set<string>();
  for (const { host, badges: list } of badges) for (const badge of list) {
    const home = shared.get(place(host, badge.run));
    const workspace = place(host, badge.workspace), run = place(badge.originHost ?? home ?? host, badge.run);
    const origin = home ? summaries.get(run)?.host ?? host : badge.originHost ?? host;
    const state = sidebarFlowState(badge), status = summaries.get(run)?.run.status;
    // ownWorkspace belongs to one session. createdFor also covers worktrees and is present on every relay badge.
    if (badge.ownWorkspace || badge.createdFor !== undefined) hidden.add(workspace);
    if (status === "closed") continue;
    if (badge.pendingArchive && !badge.unviewed && !options.archive) {
      // Older hosts only identify relays while multiple conversations remain.
      if (badge.createdWorktree && (badge.relayedWorktree || badge.relay) && (status === "active" || status === undefined)) {
        const previous = worktrees.get(workspace);
        if (!previous || (badge.relay?.position ?? 0) > (previous.badge.relay?.position ?? 0)) {
          worktrees.set(workspace, { badge, state, run, host: origin, list });
        }
      }
      continue;
    }
    const current = flows.get(workspace);
    if (!current || rowRank({ status: state.status, badge }) < rowRank({ status: current.state.status, badge: current.badge }))
      flows.set(workspace, { badge, state, run, host: origin, list });
  }
  const groups = new Map<string, RunGroup>();
  const other: RunGroupRow[] = [];
  for (const w of workspaces) {
    const at = place(w.hostId, w.id), flow = flows.get(at) ?? worktrees.get(at);
    if (!flow) {
      if (!hidden.has(at)) other.push({ key: w.key, status: w.status, order: w.order });
      continue;
    }
    let group = groups.get(flow.run);
    if (!group) {
      const summary = summaries.get(flow.run)?.run;
      groups.set(flow.run, group = { key: flow.run, title: summary?.name ?? flow.badge.tag, host: flow.host, run: summary, rows: [], finished: false });
    }
    const relay = relaySessions(flow.list, flow.badge);
    group.rows.push({ key: w.key, status: flow.state.status, order: w.order, badge: flow.badge, flowState: flow.state,
      ...(relay.length > 1 && {relay}) });
  }
  if (options.titleOnly !== false) for (const [key, { host, run }] of summaries) {
    if (run.status !== "closed" && !groups.has(key)) groups.set(key, { key, title: run.name, host, run, rows: [], finished: false });
  }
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
