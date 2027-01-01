import { test } from "node:test";
import assert from "node:assert/strict";
import type { Badge, RunSummary } from "../shared/flow";
import { otherGroupKey, sidebarRunGroups, visibleGroupRows, type RunGroupRow, type RunGroupWorkspace } from "./sidebar-runs";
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
    [{ host: "h", badges: [badge("a", "r1", { phase: "done", pendingArchive: true }), badge("b", "r2"), badge("c", "r3")] }],
    [{ host: "h", runs: [run("r1", { flow: "same", status: "ready", started: "2026-12-01T00:00:00Z" }), run("r2", { flow: "same", started: "2026-12-02T00:00:00Z" }), run("r3")] }]);
  assert.deepEqual(groups.map(g => [g.title, g.finished]), [["Run r2 #2", false], ["Run r3", false], ["Run r1", true]]);
});

test("待归档 never shows while its switch is off, whatever else a badge says", () => {
  const flags = [undefined, true] as const;
  const relay = { source: "source", position: 2, summary: "sent" };
  let hidden = 0;
  for (const phase of ["pending", "running", "waiting", "blocked", "done"] as const) for (const pendingArchive of flags) for (const unviewed of flags)
  for (const waitingFor of [undefined, "decision", "delivery", "reply"] as const) for (const activity of [undefined, "idle"] as const)
  for (const ownWorkspace of flags) for (const createdFor of [undefined, "task"]) for (const relayed of flags)
  for (const status of [undefined, "active", "ready", "closing", "closed"] as const) {
    const one = badge("tree", "r", { phase, pendingArchive, unviewed, waitingFor, activity, ownWorkspace, createdFor, ...(relayed && { relay }) });
    // The session before it in the relay is over as well.
    const badges = relayed ? [{ ...one, agent: "before", unviewed: undefined, relay: { ...relay, position: 1 } }, one] : [one];
    const rows = (archive: boolean) => sidebarRunGroups([w("tree", 0)], [{ host: "h", badges }],
      [{ host: "h", runs: status ? [run("r", { status })] : [] }], { archive }).flatMap(g => g.rows.map(row => ({ ...row, group: g.key })));
    const off = rows(false), text = JSON.stringify(one) + status;
    assert(!off.some(row => row.flowState?.state === "待归档"), text);
    if (status === "closed" || !pendingArchive || unviewed) continue;
    hidden++;
    // It is gone, and on only with the switch. A workspace the user chose goes back to 「其他工作区」 as an ordinary one.
    assert.deepEqual(off.map(row => [row.group, row.badge]), ownWorkspace || createdFor ? [] : [[otherGroupKey, undefined]], text);
    assert.deepEqual(rows(true).map(row => row.flowState?.state), ["待归档"], text);
  }
  assert(hidden > 500);
});

test("a relay row stands at its latest session, and an idle workspace neither folds away nor ends its group", () => {
  const sessions = (extra: Partial<Badge> = {}) => [2, 1, 3].map(position => badge("tree", "r", {
    agent: "agent-" + position, node: "task-" + position, phase: "done", createdFor: "task-1", ownWorkspace: undefined,
    relay: { source: "source", position, summary: "sent" }, ...extra }));
  const render = (badges: Badge[], archive = false) => sidebarRunGroups([w("tree", 0)], [{ host: "h", badges }], [{ host: "h", runs: [run("r")] }], { archive })[0];
  const idle = render(sessions());
  assert.deepEqual([idle.rows[0].badge?.agent, idle.rows[0].flowState?.state, idle.finished], ["agent-3", "空闲", false]);
  assert.deepEqual(idle.rows[0].relay?.map(b => b.agent), ["agent-1", "agent-2", "agent-3"]);
  const done: RunGroupRow[] = Array.from({ length: 8 }, (_, i) => ({ key: "d" + i, status: "done", order: i }));
  assert.ok(visibleGroupRows([...done, idle.rows[0]], { collapsed: false, more: false }).rows.includes(idle.rows[0]));
  // A session that needs you still comes first, wherever it is in the relay.
  const [second, ...others] = sessions();
  assert.equal(render([{ ...second, phase: "waiting", waitingFor: "reply" }, ...others]).rows[0].badge?.agent, "agent-2");
  // The run goes on without this workspace: its group stays open, with or without a row for it.
  const over = sessions({ pendingArchive: true });
  assert.deepEqual([render(over).rows.length, render(over).finished], [0, false]);
  assert.deepEqual([render(over, true).rows[0].badge?.agent, render(over, true).finished], ["agent-3", false]);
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
  const idle = badge("tree", "copy", { phase:"done", ownWorkspace:undefined, createdFor:"original" });
  const render = (item: Badge) => sidebarRunGroups([w("tree", 0), atB], [{host:"b", badges:[item]}],
    [{host:"b",runs:[shared]},{host:"h",runs:[shared]}]).map(g => [g.host, g.rows.map(row => row.key)]);
  assert.deepEqual(render(idle), [["h", ["b:tree"]], [undefined, ["h:tree"]]]);
  assert.deepEqual(render({ ...idle, pendingArchive:true }), [["h", []], [undefined, ["h:tree"]]]);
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

test("领航员 stands in its run's group, after the open nodes, and never holds the group open", () => {
  const nav = (workspace = "nav", extra: Partial<RunSummary> = {}) => run("r", { navigator: { workspace }, ...extra });
  const show = (status: RunGroupWorkspace["status"], badges: Badge[], runs: RunSummary[], archive = false) =>
    sidebarRunGroups([w("nav", 0, status), w("a", 1), w("b", 2)], [{ host: "h", badges }], [{ host: "h", runs }], { archive })
      .map(g => [g.title, g.rows.map(r => r.key), g.finished] as const);
  const idle = badge("a", "r", { activity: "idle" }), over = badge("b", "r", { phase: "done", pendingArchive: true });
  // Its check starts and ends every half hour. The row keeps its place meanwhile.
  for (const status of ["done", "attention", "running", "waiting"] as const)
    assert.deepEqual(show(status, [idle, over], [nav()], true), [["Run r", ["h:a", "h:nav", "h:b"], false]], status);
  for (const status of ["needs_input", "failed"] as const)
    assert.deepEqual(show(status, [idle, over], [nav()], true), [["Run r", ["h:nav", "h:a", "h:b"], false]], status);
  // It is no task: no badge, no state of a node, and the run's name for its title.
  const row = sidebarRunGroups([w("nav", 0)], [{ host: "h", badges: [] }], [{ host: "h", runs: [nav()] }])[0].rows[0];
  assert.deepEqual(row, { key: "h:nav", status: "done", order: 0, navigator: { run: "Run r" } });
  // A run whose path is done folds and sinks as before, unless 领航员 needs you.
  const ready = nav("nav", { status: "ready" }), other = ["其他工作区", ["h:a"], false] as const;
  assert.deepEqual(show("running", [over], [ready]), [["Run r", ["h:nav"], true], other]);
  assert.deepEqual(show("needs_input", [over], [ready]), [["Run r", ["h:nav"], false], other]);
  // Ending the run archives its workspace. Until that is through it doesn't come back as an ordinary one.
  assert.deepEqual(show("done", [], [nav("nav", { status: "closed" })]), [["其他工作区", ["h:a", "h:b"], false]]);
  // Hosts before this field, and a workspace with the same id on another host, change nothing.
  assert.deepEqual(show("done", [idle], [run("r")]), [["Run r", ["h:a"], false], ["其他工作区", ["h:nav", "h:b"], false]]);
  const elsewhere = sidebarRunGroups([{ ...w("nav", 0), key: "b:nav", hostId: "b" }], [], [{ host: "h", runs: [nav()] }, { host: "b", runs: [] }]);
  assert.deepEqual(elsewhere.map(g => [g.title, g.rows.map(r => r.key)]), [["Run r", []], ["其他工作区", ["b:nav"]]]);
});

test("领航员's row carries its checks, how the run stands and its icon, and is blocked while its own session asks you", () => {
  const show = (indicator: RunGroupWorkspace["status"], navigator: Partial<NonNullable<RunSummary["navigator"]>>) => {
    const [group] = sidebarRunGroups([w("nav", 0, indicator), w("a", 1)], [{ host: "h", badges: [badge("a", "r", { activity: "idle" })] }],
      [{ host: "h", runs: [run("r", { navigator: { workspace: "nav", ...navigator } })] }]);
    const row = group.rows.find(item => item.key === "h:nav")!;
    assert.equal(row.status, indicator);
    return [group.finished, group.rows.indexOf(row), row.navigator];
  };
  const seen = { checks: 3, icon: true } as const;
  // What it found is text on its row. It moves nothing in the group.
  for (const status of ["normal", "attention", "blocked"] as const)
    assert.deepEqual(show("done", { ...seen, status }), [false, 1, { run: "Run r", ...seen, status }], status);
  for (const status of ["normal", "attention"] as const)
    assert.deepEqual(show("needs_input", { ...seen, status }), [false, 0, { run: "Run r", ...seen, status: "blocked" }], status);
  // A host that says nothing about it, because it doesn't check or runs an earlier Flow, gets no status here either.
  assert.deepEqual(show("needs_input", { checks: 3 }), [false, 0, { run: "Run r", checks: 3 }]);
});

test("领航员 of a run on several hosts stands in the one group, and doesn't move that group among the others", () => {
  const replica = { home: "h", hosts: ["h", "b"] };
  const shared = run("r", { replica }), at = (host: string, id: string, order: number, status: RunGroupWorkspace["status"] = "running"): RunGroupWorkspace =>
    ({ key: host + ":" + id, hostId: host, id, status, order });
  // Only the host that started the run knows its 领航员, whichever copy of the run is read first.
  for (const indexes of [[{ host: "b", runs: [shared] }, { host: "h", runs: [{ ...shared, navigator: { workspace: "nav" } }] }],
    [{ host: "h", runs: [{ ...shared, navigator: { workspace: "nav" } }] }, { host: "b", runs: [shared] }]])
    assert.deepEqual(sidebarRunGroups([at("h", "nav", 0), at("b", "n", 1)], [{ host: "b", badges: [badge("n", "r")] }], indexes).map(g => [g.host, g.rows.map(r => r.key)]),
      [["h", ["b:n", "h:nav"]]]);
  const order = (navigator: number) => sidebarRunGroups([w("one", 1, "running"), w("two", 2, "running"), { ...w("nav", navigator, "running") }],
    [{ host: "h", badges: [badge("one", "r1"), badge("two", "r2")] }], [{ host: "h", runs: [run("r1"), run("r2", { navigator: { workspace: "nav" } })] }]).map(g => g.title);
  assert.deepEqual([order(0), order(3)], [["Run r1", "Run r2"], ["Run r1", "Run r2"]]);
});
