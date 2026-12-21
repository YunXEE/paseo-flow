import assert from "node:assert/strict";
import test from "node:test";
import type { PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import type { Run, WorkNode } from "../shared/flow";
import { fitHandoff, handOffRunCamera, jumpToNode, nodePlace, noteRunCamera, runCameraHandoff } from "./flow-run-jump";
import { hostRpcSources } from "./host-rpc";

const agentNode = (id: string, extra: Partial<WorkNode> = {}): WorkNode =>
  ({ id, name: id, x: 0, y: 0, kind: "agent", join: "any", workspaceId: "ws", prompt: "", skill: "", next: [], ...extra });
function runOf(states: Record<string, Partial<Run["states"][string]>>, nodes = Object.keys(states).map(id => agentNode(id)), extra: Partial<Run> = {}): Run {
  return { id: "r", status: "active", graph: { id: "g", name: "g", revision: 1, entry: nodes[0].id, nodes },
    states: Object.fromEntries(Object.entries(states).map(([id, s]) => [id, { phase: "running", visit: 1, turns: [], delivery: 0, ...s }])),
    messages: [], ...extra } as unknown as Run;
}
const here = { host: "mac", workspace: "w-a" };

test("点运行图节点只去它自己的、仍可打开的工作区", () => {
  const run = runOf({
    a: { agentId: "s-a", workspaceId: "w-a" }, b: { agentId: "s-b", workspaceId: "w-b" },
    fresh: { visit: 0 }, gone: { agentId: "s-g", workspaceId: "w-g", archived: true }, waiting: { agentId: "s-w", workspaceId: "w-w", visit: 2 },
  });
  // A relay node works in the workspace on screen; the click opens its own conversation there.
  assert.deepEqual(nodePlace(run, "a", here), { host: "mac", workspace: "w-a", agent: "s-a" });
  assert.deepEqual(nodePlace(run, "b", here), { host: "mac", workspace: "w-b", agent: "s-b" });
  assert.deepEqual(nodePlace(run, "waiting", here), { host: "mac", workspace: "w-w", agent: "s-w" });
  assert.equal(nodePlace(run, "fresh", here), undefined);
  assert.equal(nodePlace(run, "gone", here), undefined);
  assert.equal(nodePlace(run, "missing", here), undefined);

  const judged = runOf({ j: { workspaceId: "w-j", agentId: "x" } }, [{ id: "j", name: "j", x: 0, y: 0, kind: "human", next: [] } as never]);
  assert.equal(nodePlace(judged, "j", here), undefined);
  const ended = runOf({ b: { agentId: "s-b", workspaceId: "w-b", ownWorkspace: true }, c: { agentId: "s-c", workspaceId: "w-c" } }, undefined, { status: "closed" });
  assert.equal(nodePlace(ended, "b", here), undefined);
  assert.deepEqual(nodePlace(ended, "c", here), { host: "mac", workspace: "w-c", agent: "s-c" });

  // A node of a shared run works on the host that owns it, where the same workspace id names another workspace.
  const shared = runOf({ a: { agentId: "s-a", workspaceId: "w-a" } }, undefined, { replica: { self: "mac", home: "mac", owners: { a: "laptop" } } } as never);
  assert.deepEqual(nodePlace(shared, "a", here), { host: "laptop", workspace: "w-a", agent: "s-a" });
  const legacy = runOf({ a: { agentId: "s-a", workspaceId: "w-x" } }, [agentNode("a", { remote: { hostId: "laptop" } as never })]);
  assert.equal(nodePlace(legacy, "a", here), undefined);
});

test("跳转交出视图，只在限时内被接收，换尺寸后保持中心", () => {
  noteRunCamera("cam", { x: 10, y: 20, zoom: .5 }, { width: 800, height: 600 });
  noteRunCamera("cam", { x: 99, y: 99, zoom: 2 }, { width: 0, height: 0 });
  assert.equal(runCameraHandoff("cam"), undefined);
  handOffRunCamera("cam");
  const handed = runCameraHandoff("cam")!;
  assert.deepEqual(handed.camera, { x: 10, y: 20, zoom: .5 });
  assert.equal(runCameraHandoff("cam", handed.at + 31_000), undefined);
  assert.deepEqual(fitHandoff(handed, { width: 1000, height: 500 }), { x: 110, y: -30, zoom: .5 });
});

function fakeLayout(id: string, opts: { task?: boolean } = {}) {
  const opened: { panelId: string; params?: unknown; placement?: unknown }[] = [];
  const explorer = { id: "x", kind: "explorer", activeTabId: opts.task ? "t" : "f" };
  const state = { panes: [{ id: "m", kind: "main", activeTabId: null }, explorer], explorer: { visible: true },
    tabs: [{ id: "t", paneId: "x", panelId: "paseo-flow/flow-task", params: {} }, { id: "f", paneId: "x", panelId: "paseo/files", params: {} }] };
  const layout = {
    workspaceId: id, get: () => state, subscribe: () => () => {}, focus() {}, close() {}, move() {}, closePane() {},
    explorer: { show() {}, hide() {}, toggle() {} },
    open(target: { panelId: string; params?: unknown }, options?: { placement?: unknown }) { opened.push({ ...target, placement: options?.placement }); return {} as never; },
  } as unknown as PluginWorkspaceLayout;
  return { layout, opened };
}

test("跳到节点工作区：打开那里的运行图并选中节点，Flow 任务跟随；已归档或主机未连接时只提示", async () => {
  const source = fakeLayout("w-a", { task: true }), target = fakeLayout("w-b");
  const client = { workspaceLayout: (id: string) => id === "w-a" ? source.layout : id === "w-b" ? target.layout : assert.fail(id) };
  const routes: unknown[] = [], notes: string[] = [];
  const jump = { client, navigation: { openWorkspace: (input: unknown) => { routes.push(input); } }, notify: (m: string) => { notes.push(m); }, here,
    known: [{ hostId: "mac", id: "w-a" }, { hostId: "mac", id: "w-b" }] };
  const run = runOf({ a: { agentId: "s-a", workspaceId: "w-a" }, b: { agentId: "s-b", workspaceId: "w-b" }, c: { agentId: "s-c", workspaceId: "w-c" } });

  assert.equal(await jumpToNode(jump, run, "b"), true);
  assert.deepEqual(routes, [{ workspaceId: "w-b", serverId: "mac" }]);
  assert.deepEqual(target.opened[0], { panelId: "run-graph", params: { run: "r", node: "b", agent: "s-b" }, placement: { type: "focused" } });
  assert.deepEqual(target.opened[1], { panelId: "flow-task", params: { run: "r", agent: "s-b", view: "records" }, placement: { type: "explorer" } });

  // Without Flow 任务 on screen here, the destination's Explorer is left alone.
  const plain = fakeLayout("w-a"), again = fakeLayout("w-b");
  await jumpToNode({ ...jump, client: { workspaceLayout: (id: string) => id === "w-a" ? plain.layout : again.layout } }, run, "b");
  assert.deepEqual(again.opened.map(o => o.panelId), ["run-graph"]);

  assert.equal(await jumpToNode(jump, run, "c"), false);
  assert.match(notes.at(-1)!, /已归档/);
  assert.equal(routes.length, 2);

  // A node relaying in this workspace: its conversation tab comes to the front, or opens, without leaving the workspace.
  const focused: string[] = [];
  const relay = fakeLayout("w-a");
  (relay.layout.get().tabs as unknown as object[]).push({ id: "chat-a", paneId: "m", panelId: "paseo/agent", params: { agentId: "s-a" } });
  Object.assign(relay.layout, { focus: (id: string) => { focused.push(id); } });
  const local = { ...jump, client: { workspaceLayout: () => relay.layout } };
  assert.equal(await jumpToNode(local, run, "a"), true);
  assert.deepEqual(focused, ["chat-a"]);
  const together = runOf({ a: { agentId: "s-a", workspaceId: "w-a" }, x: { agentId: "s-x", workspaceId: "w-a" } });
  assert.equal(await jumpToNode(local, together, "x"), true);
  assert.deepEqual(relay.opened.at(-1), { panelId: "paseo/agent", params: { agentId: "s-x" }, placement: { type: "focused" } });
  assert.equal(routes.length, 2);

  const shared = runOf({ b: { agentId: "s-b", workspaceId: "w-b" } }, undefined, { replica: { self: "mac", home: "mac", owners: { b: "laptop" } } } as never);
  assert.equal(await jumpToNode(jump, shared, "b"), false);
  assert.match(notes.at(-1)!, /Flow 插件/);
  const remote = fakeLayout("w-b");
  const stop = hostRpcSources.register("laptop", { rpc: (() => {}) as never, openScreen: () => {}, workspaceLayout: () => remote.layout });
  try {
    assert.equal(await jumpToNode({ ...jump, known: [...jump.known, { hostId: "laptop", id: "w-b" }] }, shared, "b"), true);
    assert.deepEqual(routes.at(-1), { workspaceId: "w-b", serverId: "laptop" });
    assert.deepEqual(remote.opened[0].params, { run: "r", node: "b", agent: "s-b" });
  } finally { stop(); }
});
