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

function page(agents: Array<{ id: string; workspaceId: string; cwd: string; title: string; archivedAt?: string; internal?: boolean;
  labels?: Record<string, string>; persistence?: { metadata: { title: string } } }>, hasMore = false, nextCursor?: string) {
  return { entries: agents.map((agent) => ({ agent })), pageInfo: { hasMore, nextCursor } } as unknown as PaseoAgentListResult;
}
function api(list: (options: PaseoAgentListOptions) => Promise<PaseoAgentListResult>) {
  return { agents: { list } } as unknown as Pick<PaseoApi, "agents">;
}

test("workspace identity owns all its Agents, including archived, internal and nested-directory Agents", async () => {
  let calls = 0, title = "【GameFlow】fix: Camera";
  const ownership = new WorkspaceOwnership();
  const paseo = api(async (options) => {
    calls++;
    assert.equal(options.filter?.includeArchived, true);
    assert.equal(options.filter?.includeInternal, true);
    return options.page?.cursor ? page([{ id: "archive", workspaceId: "player", cwd: "d:\\Repo\\", title: title + " + 【玩家】fix: Move", archivedAt: "2026-11-08" }]) :
      page([{ id: "other", workspaceId: "map", cwd: "D:/Repo", title: "【玩家】feat: Same tag elsewhere" },
        { id: "child-directory", workspaceId: "player", cwd: "D:/Repo/Tools", title: "fix: Bare subject" },
        { id: "internal", workspaceId: "player", cwd: "D:/Repo", title: "【GameFlow】fix: Internal", internal: true }], true, "next");
  });
  assert.deepEqual(await ownership.titles(paseo, "player"), [title, "【玩家】fix: Move", "fix: Bare subject", "【GameFlow】fix: Internal"].sort());
  assert.equal(calls, 2);
  assert.deepEqual(await ownership.titles(paseo, "map"), ["【玩家】feat: Same tag elsewhere"]);
  assert.equal(calls, 2, "Workspace reads share one metadata scan");
  title = "【Editor工具】feat: Tool";
  assert((await ownership.titles(paseo, "player", true)).includes(title));
  assert.equal(calls, 4);
  assert.deepEqual(await ownership.titles(paseo, ""), []);
  await assert.rejects(new WorkspaceOwnership().titles(api(async () => page([], true, "repeat")), "player"), /分页异常/);
  await assert.rejects(new WorkspaceOwnership().titles(api(async () => { throw new Error("metadata unavailable"); }), "player"), /metadata unavailable/);
});

test("Flow task includes declared commits of its archived descendants across workspace placements", async () => {
  const metadata = (id: string, title: string, parent?: string, host = "local") => ({ id, title, cwd: "D:/Repo", workspaceId: "animation",
    labels: parent ? { "paseo.parent-agent-id": parent, "paseo.parent-server-id": host } : undefined });
  const paseo = { ...api(async options => options.page?.cursor ? page([
    { ...metadata("child", "【动画】feat: Footsteps + Migration tests", "task"), archivedAt: "2026-11-21",
      persistence: { metadata: { title: "Migration tests" } } },
    { ...metadata("grandchild", "fix: Landing", "child"), workspaceId: "test" },
    metadata("wrong-host", "fix: Other host", "task", "remote"),
    metadata("unrelated", "fix: Same checkout"),
  ]) : page([
    { ...metadata("task", "【动画】feat: Montage + Task node"), persistence: { metadata: { title: "Task node" } } },
  ], true, "next")), hosts: { list: async () => ({ self: { serverId: "local" }, hosts: [] }) } } as unknown as Pick<PaseoApi, "agents" | "hosts">;
  assert.deepEqual(await new WorkspaceOwnership().taskTitles(paseo, "task"), ["fix: Landing", "【动画】feat: Footsteps", "【动画】feat: Montage"].sort());
});

test("Workspace contains only its Agents' commits; labels and names never expand the shared left/right scope", async () => {
  const root = await mkdtemp(join(tmpdir(), "paseo-cross-workspace-"));
  const git = (args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true }).trim();
  const player = "【玩家】feat: Move", camera = "【GameFlow】fix: Camera", tool = "【Editor工具】feat: Tool";
  const stranger = "【玩家】fix: Other workspace", map = "【地图】feat: Map", bare = "fix: Bare subject";
  try {
    git(["init", "-q"]); git(["config", "user.name", "Attribution test"]); git(["config", "user.email", "test@example.invalid"]);
    for (const [path, title] of [["Player.cs", player], ["Camera.cs", camera], ["Tool.cs", tool], ["Stranger.cs", stranger], ["Map.cs", map], ["Bare.cs", bare]]) {
      await writeFile(join(root, path), "class Added {}\n"); git(["add", "--", path]); git(["commit", "-qm", title]);
    }
    const request = requestSchema.parse({ cwd: root, workspaceId: "player", workspaceName: "【玩家】", scope: "workspace", mode: "pending" });
    const retained = [player, camera, camera];
    const empty = await snapshot(request);
    assert.equal(empty.unpushedCount, 0); assert.equal(empty.totalFiles, 0, "a same-label Git commit cannot establish Agent ownership");
    const after = await snapshot(request, retained);
    assert.equal(after.unpushedCount, 2); assert.equal(after.workspaceUnpushedCount, 2); assert.equal(after.repositoryUnpushedCount, 6);
    assert.deepEqual(after.files.map((f) => f.path).sort(), ["Camera.cs", "Player.cs"]);
    assert.equal(new Set(after.commits.map((c) => c.hash)).size, 2);
    const renamed = await snapshot({ ...request, workspaceName: "A collective without a label" }, retained);
    assert.equal(renamed.unpushedCount, 2); assert.equal(renamed.workspaceUnpushedCount, 2);
    assert.deepEqual(renamed.files, after.files, "renaming the Workspace cannot change ownership");
    const stats = await sidebar({ items: [{ id: "player", name: "A collective without a label", cwd: root },
      { id: "other", name: "【玩家】", cwd: root }, { id: "empty", name: "No label", cwd: root }] }, { player: retained, other: [stranger] });
    assert(stats.items.every((item) => item.error === null));
    assert.equal(stats.items[0].unpushed, 2); assert.equal(stats.items[1].unpushed, 1);
    assert.equal(stats.items[0].codeAdded, renamed.summaries.find((s) => s.category === "code")?.added);
    assert.equal(stats.items[2].unpushed, 0); assert.equal(stats.items[2].codeAdded, 0, "unlabelled and empty must never fall back to the repository");
    const other = await snapshot({ ...request, workspaceId: "other" }, [stranger]);
    assert.deepEqual(other.files.map((f) => f.path), ["Stranger.cs"], "same directory and same label cannot mix Workspace members");
    const agent = await snapshot({ ...request, scope: "agent", agentTitle: player }, retained);
    assert.equal(agent.unpushedCount, 1); assert.equal(agent.workspaceUnpushedCount, 2);
    assert.deepEqual(agent.files.map((f) => f.path), ["Player.cs"]);
    const taskRequest = { ...request, scope: "agent" as const, agentId: "task", agentTitle: `${player} + Task node` };
    const receipt = agent.commits[0].hash;
    const task = { name: "Task node", hashes: [receipt, receipt], titles: [player, camera, tool] };
    const rolledUp = await snapshot(taskRequest, retained, task);
    assert.equal(rolledUp.taskName, "Task node");
    assert.equal(rolledUp.unpushedCount, 3, "receipt and descendant matches are combined once by hash");
    assert.deepEqual(rolledUp.files.map(f => f.path).sort(), ["Camera.cs", "Player.cs", "Tool.cs"]);
    const reportedOnly = await snapshot(taskRequest, retained, { ...task, titles: [] });
    assert.deepEqual(reportedOnly.commits.map(c => c.hash), [receipt], "task metadata is part of the dataset identity");
    const updated = await snapshot(request, [...retained, tool, bare]);
    assert.equal(updated.unpushedCount, 4, "metadata changes invalidate the dataset even when HEAD is unchanged");
    assert(updated.commits.some((commit) => commit.title === bare), "unlabelled Commit subjects can belong to an Agent");
    const single = await snapshot({ ...request, mode: "commit", commit: after.commits.find((c) => c.title === camera)!.hash }, retained);
    assert.equal(single.selectedCommit?.title, camera); assert.deepEqual(single.files.map((f) => f.path), ["Camera.cs"]);
    await assert.rejects(snapshot({ ...request, workspaceId: "" }, retained), /Workspace ID/);
    const repository = await snapshot({ ...request, scope: "repository" }, retained);
    assert.equal(repository.unpushedCount, 6);
    git(["update-ref", "refs/remotes/origin/main", receipt]);
    const afterPush = await snapshot({ ...taskRequest, fresh: true }, retained, task);
    assert.equal(afterPush.unpushedCount, 2, "already-pushed task commits stay out of the pending count");
    assert.deepEqual(afterPush.files.map(f => f.path).sort(), ["Camera.cs", "Tool.cs"]);
    assert.equal(git(["status", "--porcelain"]), "", "inspection leaves the repository unchanged");
  } finally {
    if (!root.startsWith(join(tmpdir(), "paseo-cross-workspace-"))) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});
