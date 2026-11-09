import assert from "node:assert/strict";
import { test } from "node:test";
import type { PaseoApi, PaseoAgentListOptions, PaseoAgentListResult } from "@getpaseo/client";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requestSchema } from "../shared/changes";
import { snapshot, sidebar } from "./changes";
import { WorkspaceOwnership } from "./ownership";

function page(agents: Array<{ id: string; workspaceId: string; cwd: string; title: string; archivedAt?: string; internal?: boolean }>, hasMore = false, nextCursor?: string) {
  return { entries: agents.map((agent) => ({ agent })), pageInfo: { hasMore, nextCursor } } as unknown as PaseoAgentListResult;
}
function api(list: (options: PaseoAgentListOptions) => Promise<PaseoAgentListResult>) {
  return { agents: { list } } as unknown as Pick<PaseoApi, "agents">;
}

test("ownership reads archived metadata across pages, isolates workspace and directory, and refreshes retained titles", async () => {
  let calls = 0, title = "【GameFlow】fix: Camera";
  const ownership = new WorkspaceOwnership();
  const paseo = api(async (options) => {
    calls++;
    assert.equal(options.filter?.includeArchived, true);
    assert.equal(options.filter?.includeInternal, false);
    return options.page?.cursor ? page([{ id: "archive", workspaceId: "player", cwd: "d:\\Repo\\", title: title + " + 【玩家】fix: Move", archivedAt: "2026-11-08" }]) :
      page([{ id: "other", workspaceId: "map", cwd: "D:/Repo", title: "【地图】feat: Map" },
        { id: "wrong-repo", workspaceId: "player", cwd: "D:/Elsewhere", title: "【GameFlow】fix: Other" },
        { id: "internal", workspaceId: "player", cwd: "D:/Repo", title: "【GameFlow】fix: Internal", internal: true }], true, "next");
  });
  assert.deepEqual(await ownership.titles(paseo, "player", "D:/Repo"), [title, "【玩家】fix: Move"]);
  assert.equal(calls, 2);
  assert.deepEqual(await ownership.titles(paseo, "map", "D:/Repo"), ["【地图】feat: Map"]);
  assert.equal(calls, 2, "Workspace reads share one metadata scan");
  title = "【Editor工具】feat: Tool";
  assert((await ownership.titles(paseo, "player", "D:/Repo", true)).includes(title));
  assert.equal(calls, 4);
  assert.deepEqual(await ownership.titles(paseo, "", "D:/Repo"), []);
  await assert.rejects(new WorkspaceOwnership().titles(api(async () => page([], true, "repeat")), "player", "D:/Repo"), /分页异常/);
  await assert.rejects(new WorkspaceOwnership().titles(api(async () => { throw new Error("metadata unavailable"); }), "player", "D:/Repo"), /metadata unavailable/);
});

test("cross-tag commits enter workspace files and counts once, sidebar agrees, and Agent scope stays isolated", async () => {
  const root = await mkdtemp(join(tmpdir(), "paseo-cross-workspace-"));
  const git = (args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true }).trim();
  const player = "【玩家】feat: Move", camera = "【GameFlow】fix: Camera", tool = "【Editor工具】feat: Tool", map = "【地图】feat: Map";
  try {
    git(["init", "-q"]); git(["config", "user.name", "Attribution test"]); git(["config", "user.email", "test@example.invalid"]);
    for (const [path, title] of [["Player.cs", player], ["Camera.cs", camera], ["Tool.cs", tool], ["Map.cs", map]]) {
      await writeFile(join(root, path), "class Added {}\n"); git(["add", "--", path]); git(["commit", "-qm", title]);
    }
    const request = requestSchema.parse({ cwd: root, workspaceId: "player", workspaceName: "【玩家】", scope: "workspace", mode: "pending" });
    const retained = [player, camera, camera];
    const before = await snapshot(request);
    const after = await snapshot(request, retained);
    assert.equal(before.unpushedCount, 1);
    assert.equal(after.unpushedCount, 2); assert.equal(after.workspaceUnpushedCount, 2); assert.equal(after.repositoryUnpushedCount, 4);
    assert.deepEqual(after.files.map((f) => f.path).sort(), ["Camera.cs", "Player.cs"]);
    assert.equal(new Set(after.commits.map((c) => c.hash)).size, 2);
    assert(after.notices.some((notice) => notice.includes("1 条跨标签")));
    const stats = await sidebar({ items: [{ id: "player", name: "【玩家】", cwd: root }] }, { player: retained });
    assert.equal(stats.items[0].error, null); assert.equal(stats.items[0].unpushed, 2);
    assert.equal(stats.items[0].codeAdded, after.summaries.find((s) => s.category === "code")?.added);
    const agent = await snapshot({ ...request, scope: "agent", agentTitle: player }, retained);
    assert.equal(agent.unpushedCount, 1); assert.equal(agent.workspaceUnpushedCount, 2);
    assert.deepEqual(agent.files.map((f) => f.path), ["Player.cs"]);
    const updated = await snapshot(request, [...retained, tool]);
    assert.equal(updated.unpushedCount, 3, "metadata changes invalidate the dataset even when HEAD is unchanged");
    const single = await snapshot({ ...request, mode: "commit", commit: after.commits.find((c) => c.title === camera)!.hash }, retained);
    assert.equal(single.selectedCommit?.title, camera); assert.deepEqual(single.files.map((f) => f.path), ["Camera.cs"]);
    assert.equal(git(["status", "--porcelain"]), "", "inspection leaves the repository unchanged");
  } finally { await rm(root, { recursive: true, force: true }); }
});
