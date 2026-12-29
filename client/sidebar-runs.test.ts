import { test } from "node:test";
import assert from "node:assert/strict";
import type { Badge, RunSummary } from "../shared/flow";
import { sidebarRunGroups, visibleGroupRows, type RunGroupRow, type RunGroupWorkspace } from "./sidebar-runs";
import { runGroupDetail } from "./run-labels";

const w = (id: string, order: number, status: RunGroupWorkspace["status"] = "done"): RunGroupWorkspace => ({ key: "h:" + id, hostId: "h", id, status, order });
const badge = (workspace: string, run: string, extra: Partial<Badge> = {}): Badge =>
  ({ agent: "a-" + workspace, node: workspace, tag: "Flow " + run, run, round: 1, phase: "running", action: "", workspace, ownWorkspace: true, ...extra });
const run = (id: string, extra: Partial<RunSummary> = {}): RunSummary =>
  ({ id, flow: "f-" + id, name: "Run " + id, status: "active", started: "2026-12-01T00:00:00Z", completed: 0, total: 4, decisions: 0, ...extra });

test("the sidebar groups workspaces by run and orders groups by their most urgent row", () => {
  const groups = sidebarRunGroups(
    [w("n1", 0, "running"), w("n2", 1, "running"), w("n3", 2, "done"), w("plain", 3, "running")],
    [{ host: "h", badges: [badge("n1", "r1"), badge("n2", "r2", { phase: "waiting", waitingFor: "delivery" }), badge("n3", "r1", { phase: "blocked" })] }],
    [{ host: "h", runs: [run("r1"), run("r2")] }]);
  assert.deepEqual(groups.map(g => g.title), ["Run r2", "Run r1", "其他工作区"]);
  // Inside a group: needs input, then failed, then running, then done.
  assert.deepEqual(groups[1].rows.map(r => [r.key, r.flowState?.state]), [["h:n3", "阻断"], ["h:n1", "运行中"]]);
  assert.equal(groups[0].rows[0].flowState?.state, "待验收");
  assert.deepEqual(groups[2].rows.map(r => r.key), ["h:plain"]);
});

test("viewed nodes waiting to be archived leave the sidebar and a run left without rows keeps its title", () => {
  const groups = sidebarRunGroups([w("n1", 0), w("shared", 1)],
    [{ host: "h", badges: [badge("n1", "r1", { phase: "done", pendingArchive: true }), badge("shared", "r1", { phase: "done", pendingArchive: true, ownWorkspace: undefined })] }],
    [{ host: "h", runs: [run("r1", { status: "ready", completed: 4, progress: { done: 4, running: 0, waiting: 0, joining: 0, blocked: 0 } })] }]);
  assert.deepEqual(groups.map(g => [g.title, g.rows.map(r => r.key), g.finished]), [["Run r1", [], true], ["其他工作区", ["h:shared"], false]]);
  assert.equal(runGroupDetail(groups[0].run!), "4/4");
  // Unviewed, it stays; with 「显示待归档工作区」 on, a viewed one comes back as 待归档.
  const unviewed = sidebarRunGroups([w("n1", 0)], [{ host: "h", badges: [badge("n1", "r1", { phase: "done", pendingArchive: true, unviewed: true })] }],
    [{ host: "h", runs: [run("r1")] }]);
  assert.deepEqual(unviewed[0].rows.map(r => [r.key, r.flowState?.state]), [["h:n1", "待查看"]]);
  const archive = sidebarRunGroups([w("n1", 0)], [{ host: "h", badges: [badge("n1", "r1", { phase: "done", pendingArchive: true })] }],
    [{ host: "h", runs: [run("r1")] }], { archive: true });
  assert.deepEqual(archive[0].rows.map(r => [r.key, r.flowState?.state]), [["h:n1", "待归档"]]);
  assert.equal(runGroupDetail(run("r2", { waiting: 1, blocked: 1, progress: { done: 2, running: 1, waiting: 1, joining: 0, blocked: 1 } })), "2/4");
});

test("the same Flow running twice shows two groups, the later one marked #2; finished runs sink", () => {
  const groups = sidebarRunGroups([w("a", 0, "done"), w("b", 1, "running"), w("c", 2, "running")],
    [{ host: "h", badges: [badge("a", "r1", { phase: "done" }), badge("b", "r2"), badge("c", "r3")] }],
    [{ host: "h", runs: [run("r1", { flow: "same", started: "2026-12-01T00:00:00Z" }), run("r2", { flow: "same", started: "2026-12-02T00:00:00Z" }), run("r3")] }]);
  assert.deepEqual(groups.map(g => [g.title, g.finished]), [["Run r2 #2", false], ["Run r3", false], ["Run r1", true]]);
});

test("an individual worktree follows the archive switch while the next node runs in its own worktree", () => {
  const tree = (name: string, extra: Partial<Badge> = {}) => badge(name, "r", {
    ownWorkspace: undefined, createdFor: name, createdWorktree: true, ...extra,
  });
  const plan = tree("plan", { phase: "done", pendingArchive: true });
  const render = (archive: boolean, first = plan, indexed = true) => sidebarRunGroups([w("plan", 0), w("task", 1, "running")],
    [{ host: "h", badges: [first, tree("task")] }], [{ host: "h", runs: indexed ? [run("r")] : [] }], { archive })
    .map(group => group.rows.map(row => [row.key, row.flowState?.state]));
  const running = ["h:task", "运行中"];
  assert.deepEqual(render(false), [[running]]);
  assert.deepEqual(render(true), [[running, ["h:plan", "待归档"]]]);
  assert.deepEqual(render(false, plan, false), [[running]]);
  assert.deepEqual(render(false, { ...plan, unviewed: true }), [[["h:plan", "待查看"], running]]);
});

test("a viewed relay in a Flow-created worktree stays with its active run until archive", () => {
  const sessions = [2, 1, 3].map(position => badge("tree", "r", {
    agent: "agent-" + position, node: "task-" + position, phase: "done", pendingArchive: true,
    createdFor: "task-1", createdWorktree: true, ownWorkspace: undefined, relay: { source: "source", position, summary: "sent" },
  }));
  const here = [w("tree", 1), w("own", 2), w("chosen", 3)];
  const active = run("r", { completed: 3, pendingArchive: 3, waiting: 1 });
  const render = (list: Badge[], summary?: RunSummary, archive = false) => sidebarRunGroups(here, [
    { host: "h", badges: [...list,
      badge("own", "r", { phase: "done", pendingArchive: true, createdFor: "single" }),
      badge("chosen", "r", { phase: "done", pendingArchive: true, ownWorkspace: undefined })] }
  ], [{ host: "h", runs: summary ? [summary] : [] }], { archive });
  const groups = render(sessions, active);
  assert.deepEqual(groups.map(g => [g.title, g.rows.map(row => row.key)]),
    [["Run r", ["h:tree"]], ["其他工作区", ["h:chosen"]]]);
  assert.equal(groups[0].finished, false);
  assert.equal(groups[0].rows[0].flowState?.state, "待归档");
  assert.deepEqual(groups[0].rows[0].relay?.map(b => b.agent), ["agent-1", "agent-2", "agent-3"]);
  assert.equal(groups[0].rows[0].badge?.agent, "agent-3");
  // Badges may arrive before the index. A live or unviewed session always wins over a fallback.
  assert.equal(render(sessions)[0].rows[0].key, "h:tree");
  assert.equal(render([...sessions, badge("tree", "r2")], active)[0].rows[0].badge?.run, "r2");
  const unread = [{ ...sessions[0], unviewed: true }, ...sessions.slice(1)];
  assert.equal(render(unread, active)[0].rows[0].badge?.agent, "agent-2");
  assert.equal(render(sessions, active, true)[0].rows.length, 3);
  for (const archive of [true, false]) {
    const closed = render(sessions, { ...active, status: "closed" }, archive);
    assert.deepEqual(closed.flatMap(g => g.rows.map(r => r.key)), ["h:chosen"]);
  }
  assert.equal(sidebarRunGroups([], [{host:"h", badges:sessions}], [{host:"h",runs:[active]}])[0].rows.length, 0);
});

test("a viewed relay in a workspace of an existing checkout follows 「显示待归档工作区」, on one host or several", () => {
  const relay = (position: number) => ({ relay: { source: "source", position, summary: "sent" } });
  const viewed = { phase: "done", pendingArchive: true, createdFor: "task-1" } as const;
  const creator = badge("main", "r", { ...viewed, ...relay(1) });
  const last = badge("main", "r", { ...viewed, ...relay(2), agent: "last", ownWorkspace: undefined });
  const render = (badges: Badge[], archive: boolean, extra: Partial<RunSummary> = {}) => sidebarRunGroups([w("main", 0)],
    [{ host: "h", badges }], [{ host: "h", runs: [run("r", extra)] }], { archive }).map(g => [g.title, g.rows.map(r => r.flowState?.state)]);
  for (const extra of [{}, { replica: { home: "other", hosts: ["other", "h"] } }]) {
    // The creator's badge goes once its session is archived. The workspace never moves to 「其他工作区」.
    for (const badges of [[creator, last], [last]]) {
      assert.deepEqual(render(badges, false, extra), [["Run r", []]]);
      assert.deepEqual(render(badges, true, extra), [["Run r", ["待归档"]]]);
    }
    assert.deepEqual(render([creator, { ...last, unviewed: true }], false, extra), [["Run r", ["待查看"]]]);
  }
});

test("worktree ownership is scoped to the host and replica home, including after the creator session is archived", () => {
  const atB = { ...w("tree", 1), key: "b:tree", hostId: "b" };
  const shared = run("copy", { replica: { home: "h", hosts: ["h", "b"] } });
  const pending = badge("tree", "copy", { phase:"done", pendingArchive:true, ownWorkspace:undefined,
    createdFor:"original", createdWorktree:true, relayedWorktree:true });
  const groups = sidebarRunGroups([w("tree", 0), atB], [{host:"b", badges:[pending]}],
    [{host:"b",runs:[shared]},{host:"h",runs:[shared]}]);
  assert.deepEqual(groups.map(g => [g.host, g.rows.map(row => row.key)]), [["h", ["b:tree"]], [undefined, ["h:tree"]]]);
});

test("a group shows seven rows with every unfinished one, and a folded group keeps the open workspace", () => {
  const rows: RunGroupRow[] = Array.from({ length: 10 }, (_, i) => ({ key: "k" + i, status: i < 2 ? "running" : "done", order: i }));
  const shown = visibleGroupRows(rows, { collapsed: false, more: false });
  assert.deepEqual([shown.rows.length, shown.overflow], [7, true]);
  assert.equal(visibleGroupRows(rows, { collapsed: false, more: false, active: "k9" }).rows.at(-1)?.key, "k9");
  assert.equal(visibleGroupRows(rows, { collapsed: false, more: true }).rows.length, 10);
  assert.deepEqual(visibleGroupRows(rows, { collapsed: true, more: false, active: "k4" }), { rows: [], overflow: false });
  assert.deepEqual(visibleGroupRows(rows.slice(0, 5), { collapsed: false, more: false }).overflow, false);
});

test("a Flow node whose session went idle without delivering stays among the open rows", () => {
  const groups = sidebarRunGroups([w("idle", 0, "done"), w("live", 1, "running")],
    [{ host: "h", badges: [badge("idle", "r1", { activity: "idle" }), badge("live", "r1")] }], [{ host: "h", runs: [run("r1")] }]);
  assert.deepEqual(groups[0].rows.map(r => [r.key, r.status, r.flowState?.state]), [["h:live", "running", "运行中"], ["h:idle", "idle", "空闲"]]);
  // Behind eight finished rows it still shows; a plain idle workspace there waits behind 「显示更多」.
  const idle = groups[0].rows[1];
  const rows: RunGroupRow[] = [...Array.from({ length: 8 }, (_, i) => ({ key: "d" + i, status: "done" as const, order: i })), idle];
  assert.ok(visibleGroupRows(rows, { collapsed: false, more: false }).rows.includes(idle));
  assert.ok(!visibleGroupRows([...rows.slice(0, 8), { ...idle, badge: undefined }], { collapsed: false, more: false }).rows.some(r => r.key === "h:idle"));
});

test("a run shared by two hosts is one group under the host that started it, with each host's workspaces in it", () => {
  const at = (host: string, id: string, order: number): RunGroupWorkspace => ({ key: host + ":" + id, hostId: host, id, status: "running", order });
  const shared = { replica: { home: "a", hosts: ["a", "b"] } };
  const groups = sidebarRunGroups([at("a", "n1", 0), at("b", "n2", 1)],
    [{ host: "a", badges: [badge("n1", "r1")] }, { host: "b", badges: [badge("n2", "r1")] }],
    [{ host: "b", runs: [run("r1", { name: "Copy on b", ...shared })] }, { host: "a", runs: [run("r1", { name: "Copy on a", ...shared })] }]);
  assert.deepEqual(groups.map(g => [g.title, g.host, g.rows.map(r => r.key)]), [["Copy on a", "a", ["a:n1", "b:n2"]]]);
});
