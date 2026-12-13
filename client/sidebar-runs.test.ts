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
  assert.equal(groups[0].rows[0].flowState?.state, "待确认交付");
  assert.deepEqual(groups[2].rows.map(r => r.key), ["h:plain"]);
});

test("viewed nodes waiting to be archived leave the sidebar and a run left without rows keeps its title", () => {
  const groups = sidebarRunGroups([w("n1", 0), w("shared", 1)],
    [{ host: "h", badges: [badge("n1", "r1", { phase: "done", pendingArchive: true }), badge("shared", "r1", { phase: "done", pendingArchive: true, ownWorkspace: undefined })] }],
    [{ host: "h", runs: [run("r1", { status: "ready", completed: 4, progress: { done: 4, running: 0, waiting: 0, joining: 0, blocked: 0 } })] }]);
  assert.deepEqual(groups.map(g => [g.title, g.rows.map(r => r.key), g.finished]), [["Run r1", [], true], ["其他工作区", ["h:shared"], false]]);
  assert.equal(runGroupDetail(groups[0].run!), "4/4");
  // Unviewed, it stays; with background workspaces shown, a viewed one comes back as 待归档.
  const unviewed = sidebarRunGroups([w("n1", 0)], [{ host: "h", badges: [badge("n1", "r1", { phase: "done", pendingArchive: true, unviewed: true })] }],
    [{ host: "h", runs: [run("r1")] }]);
  assert.deepEqual(unviewed[0].rows.map(r => [r.key, r.flowState?.state]), [["h:n1", "待查看"]]);
  const background = sidebarRunGroups([w("n1", 0)], [{ host: "h", badges: [badge("n1", "r1", { phase: "done", pendingArchive: true })] }],
    [{ host: "h", runs: [run("r1")] }], { background: true });
  assert.deepEqual(background[0].rows.map(r => [r.key, r.flowState?.state]), [["h:n1", "待归档"]]);
  assert.equal(runGroupDetail(run("r2", { waiting: 1, blocked: 1, progress: { done: 2, running: 1, waiting: 1, joining: 0, blocked: 1 } })), "2/4");
});

test("the same Flow running twice shows two groups, the later one marked #2; finished runs sink", () => {
  const groups = sidebarRunGroups([w("a", 0, "done"), w("b", 1, "running"), w("c", 2, "running")],
    [{ host: "h", badges: [badge("a", "r1", { phase: "done" }), badge("b", "r2"), badge("c", "r3")] }],
    [{ host: "h", runs: [run("r1", { flow: "same", started: "2026-12-01T00:00:00Z" }), run("r2", { flow: "same", started: "2026-12-02T00:00:00Z" }), run("r3")] }]);
  assert.deepEqual(groups.map(g => [g.title, g.finished]), [["Run r2 #2", false], ["Run r3", false], ["Run r1", true]]);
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

test("a run shared by two hosts is one group under the host that started it, with each host's workspaces in it", () => {
  const at = (host: string, id: string, order: number): RunGroupWorkspace => ({ key: host + ":" + id, hostId: host, id, status: "running", order });
  const shared = { replica: { home: "a", hosts: ["a", "b"] } };
  const groups = sidebarRunGroups([at("a", "n1", 0), at("b", "n2", 1)],
    [{ host: "a", badges: [badge("n1", "r1")] }, { host: "b", badges: [badge("n2", "r1")] }],
    [{ host: "b", runs: [run("r1", { name: "Copy on b", ...shared })] }, { host: "a", runs: [run("r1", { name: "Copy on a", ...shared })] }]);
  assert.deepEqual(groups.map(g => [g.title, g.host, g.rows.map(r => r.key)]), [["Copy on a", "a", ["a:n1", "b:n2"]]]);
});
