import assert from "node:assert/strict";
import { test } from "node:test";
import type { PaseoAgentListResult } from "./paseo-types";
import { listWorkspaceAgents, showAgentInSidebar, sidebarFlowState } from "./agents";

test("the sidebar shows top-level conversations and Flow tasks while hiding subagents and background helpers", () => {
  const root = { background: false, parentAgent: null, parentAgentId: null, labels: {} };
  const parent = { kind: "agent", id: "flow", hostId: "host", key: "host/flow" } as const;
  const agents: Array<Parameters<typeof showAgentInSidebar>[0] & { id: string }> = [
    { ...root, id: "manual" },
    { ...root, id: "flow", labels: { "flow.run": "run", "flow.node": "node" } },
    { ...root, id: "subagent", parentAgentId: "flow" },
    { ...root, id: "remote-subagent", parentAgent: parent },
    { ...root, id: "open-montage-subagent", labels: { "paseo.parent-agent-id": "flow", "paseo.open-agent-tab.desktop": "true" } },
    { ...root, id: "background", background: true },
  ];
  assert.deepEqual(agents.filter(showAgentInSidebar).map(agent => agent.id), ["manual", "flow"]);
});


test("Flow labels retain their delivery phase and review state", () => {
  const delivered = { phase: "done" } as const;
  const unread = { ...delivered, unviewed: true };
  const pendingArchive = { ...unread, pendingArchive: true };
  assert.deepEqual(sidebarFlowState({ phase: "pending" }), { status: "pending", state: "未开始" });
  assert.deepEqual(sidebarFlowState({ phase: "running" }), { status: "running", state: "运行中" });
  // A node at work shows what its session does, as Paseo shows the same session.
  assert.deepEqual(sidebarFlowState({ phase: "running", activity: "idle" }), { status: "idle", state: "空闲" });
  assert.deepEqual(sidebarFlowState({ phase: "running", activity: "input" }), { status: "needs_input", state: "需要输入" });
  assert.deepEqual(sidebarFlowState({ phase: "running", activity: "error" }), { status: "failed", state: "出错" });
  assert.deepEqual(sidebarFlowState({ phase: "done", activity: "idle" }), { status: "idle", state: "空闲" });
  assert.deepEqual(sidebarFlowState({ phase: "blocked" }), { status: "failed", state: "阻断" });
  assert.deepEqual(sidebarFlowState({ phase: "waiting" }), { status: "needs_input", state: "待回复" });
  assert.deepEqual(sidebarFlowState({ phase: "waiting", waitingFor: "delivery" }), { status: "needs_input", state: "待验收" });
  assert.deepEqual(sidebarFlowState({ phase: "done", waitingFor: "decision", unviewed: true }), { status: "needs_input", state: "待判断" });
  // Seen, while the run may still come back to its workspace, such as after a PR review.
  assert.deepEqual(sidebarFlowState(delivered), { status: "idle", state: "空闲" });
  assert.deepEqual(sidebarFlowState(unread), { status: "attention", state: "待查看" });
  assert.deepEqual(sidebarFlowState(pendingArchive), { status: "attention", state: "待查看" });
  assert.deepEqual(sidebarFlowState({ ...pendingArchive, unviewed: false }), { status: "done", state: "待归档" });
});

function page(agents: Array<{ id: string; workspaceId: string; title: string; status?: string; archivedAt?: string }>, hasMore = false, nextCursor?: string) {
  return { entries: agents.map((a) => ({ agent: { cwd: "D:/Shared", status: "idle", ...a } })), pageInfo: { hasMore, nextCursor } } as unknown as PaseoAgentListResult;
}
test("workspace Agent picker follows pagination and filters by workspace identity, not shared directory", async () => {
  const seen: Array<string | undefined> = [];
  const result = await listWorkspaceAgents(async (options) => {
    seen.push(options.page?.cursor);
    return options.page?.cursor ? page([{ id: "running", workspaceId: "mine", title: "【玩家】fix: B", status: "running" }]) :
      page([{ id: "other", workspaceId: "theirs", title: "Other" }, { id: "mine", workspaceId: "mine", title: "【玩家】feat: A" },
        { id: "archived", workspaceId: "mine", title: "Archived", archivedAt: "2026-01-01" }], true, "next");
  }, "mine");
  assert.deepEqual(seen, [undefined, "next"]);
  assert.deepEqual(result.map((a) => a.id), ["running", "mine"]);
});
test("broken pagination reports an error instead of hanging the Agent picker", async () => {
  await assert.rejects(listWorkspaceAgents(async () => page([], true, "repeat"), "mine"), /分页异常/);
});
