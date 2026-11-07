import assert from "node:assert/strict";
import { test } from "node:test";
import type { PaseoAgentListResult } from "@getpaseo/client";
import { listWorkspaceAgents } from "./agents";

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
