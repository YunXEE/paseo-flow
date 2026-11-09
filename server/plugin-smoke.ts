// Native SDK/CLI validation only; this never opens or drives a client UI.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { PaseoApi } from "@getpaseo/client";
import { changesRpc, historyRpc, sidebarRpc, extractTag, type Snapshot } from "../shared/changes";
import { listWorkspaceAgents } from "../client/agents";
import { WorkspaceOwnership } from "./ownership";

const client = new DaemonClient({ url: "ws://127.0.0.1:6767/ws", clientId: "categorized-changes-validation", clientType: "cli", appVersion: "0.15.3",
  localCredential: async () => (await readFile(join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "local-credential"), "utf8")).trim(),
  reconnect: { enabled: false }, connectTimeoutMs: 10_000 });
try {
  await client.connect();
  const plugin = (await client.listPlugins()).find((p) => p.id === "paseo-umbra-changes");
  assert.equal(plugin?.status, "running");
  const catalog = (await client.getPluginCatalog()).find((p) => p.id === "paseo-umbra-changes");
  assert(catalog && catalog.clientBundle.length > 100);
  const cwd = process.env.CHANGES_REPO;
  assert(cwd, "Set CHANGES_REPO to the repository to inspect.");
  const request = { cwd, scope: "repository", mode: "working", limit: 15, fresh: true };
  const coldStart = performance.now();
  const result = changesRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", request));
  const coldMs = Math.round(performance.now() - coldStart), hotStart = performance.now();
  const filtered = changesRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", { ...request, fresh: false, search: result.files[0]?.path ?? "", limit: 1 }));
  const hotMs = Math.round(performance.now() - hotStart);
  assert.equal(filtered.sampledAt, result.sampledAt, "filtering must reuse repository scan data");
  assert(result.root.length > 0); assert(result.head.length >= 40);
  assert.deepEqual(result.summaries.map((summary) => summary.category), ["code", "binary"]);
  assert(result.files.filter((file) => file.category === "binary").every((file) => file.added === null && file.deleted === null));
  const binarySummary = result.summaries.find((s) => s.category === "binary")!;
  assert.equal(binarySummary.changed, binarySummary.addedFiles + binarySummary.deletedFiles + binarySummary.editedFiles);
  if (result.lfsSummary) {
    assert.equal(result.lfsSummary.changed, result.lfsSummary.addedFiles + result.lfsSummary.deletedFiles + result.lfsSummary.editedFiles);
    const lfsFiles = changesRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", { ...request, fresh: false, category: "binary", lfsOnly: true }));
    assert(lfsFiles.files.every((f) => f.lfs && f.category === "binary"));
    assert.equal(lfsFiles.totalFiles, result.lfsSummary.changed);
  }
  const workspacePage = await client.fetchWorkspaces({ page: { limit: 200 } });
  assert(!workspacePage.pageInfo.hasMore, "Live verification requires the complete Workspace page.");
  const playerWorkspace = workspacePage.entries.find((w) => w.name === "【玩家】" && (w.workspaceDirectory || w.projectRootPath).replace(/\\/g, "/").toLowerCase() === result.root.toLowerCase());
  assert(playerWorkspace, "Expected the inspected repository's player workspace.");
  const workspaces = workspacePage.entries.filter((w) => w.projectId === playerWorkspace.projectId);
  const items = workspaces.map((w) => ({ id: w.id, name: w.name, cwd }));
  const sidebar = sidebarRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.sidebar", { items }));
  assert(sidebar.items.every((item) => item.error === null));
  const ownership = new WorkspaceOwnership();
  const paseo = { agents: { list: (options) => client.fetchAgents(options) } } as Pick<PaseoApi, "agents">;
  function commitsAt(data: Snapshot) {
    const run = (args: string[]) => execFileSync("git", ["--no-optional-locks", "-c", `safe.directory=${data.root}`, "-C", data.root, ...args], { encoding: "utf8", windowsHide: true }).trimEnd();
    const all = run(["log", "--format=%H%x00%s", data.head]).split("\n").map((line) => {
      const [hash, title] = line.split("\0"); return { hash, title };
    });
    const hashes = new Set(run(["rev-list", data.head, ...(data.pushBase && data.pushBase !== "全部远端分支" ? ["--not", data.pushBase] : ["--not", "--remotes"])]).split("\n").filter(Boolean));
    return { all, hashes };
  }
  const workspaceAudit = [];
  for (const workspace of workspaces) {
    const titles = new Set(await ownership.titles(paseo, workspace.id));
    const scope = changesRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", {
      cwd, workspaceId: workspace.id, scope: "workspace", workspaceName: workspace.name, mode: "pending", limit: 1,
    }));
    const { all, hashes } = commitsAt(scope), owned = all.filter((commit) => titles.has(commit.title));
    const expected = owned.filter((commit) => hashes.has(commit.hash));
    assert.equal(scope.unpushedCount, expected.length, workspace.name + " must contain only its Agents' unpublished commits");
    assert.equal(scope.workspaceUnpushedCount, expected.length);
    assert.equal(scope.repositoryUnpushedCount, hashes.size);
    assert(scope.commits.every((commit) => titles.has(commit.title) && hashes.has(commit.hash)));
    assert.deepEqual(scope.summaries.map((summary) => summary.category), ["code", "binary"]);
    const left = sidebar.items.find((item) => item.id === workspace.id)!;
    const code = scope.summaries.find((s) => s.category === "code")!, binary = scope.summaries.find((s) => s.category === "binary")!;
    assert.equal(left.unpushed, scope.unpushedCount, workspace.name + " left/right Commit count");
    assert.equal(left.codeAdded, code.added); assert.equal(left.codeDeleted, code.deleted);
    assert.equal(left.binaryFiles, binary.changed); assert.equal(left.binaryAdded, binary.addedFiles);
    assert.equal(left.binaryDeleted, binary.deletedFiles); assert.equal(left.binaryEdited, binary.editedFiles);
    assert.equal(left.binaryBefore, binary.beforeBytes); assert.equal(left.binaryAfter, binary.afterBytes);
    const excludedSameTag = all.filter((commit) => extractTag(workspace.name) && extractTag(commit.title) === extractTag(workspace.name) && !titles.has(commit.title));
    workspaceAudit.push({ id: workspace.id, workspace: workspace.name, ownedHistory: owned.length, ownedUnpushed: expected.length, codeAdded: left.codeAdded, codeDeleted: left.codeDeleted, binaryFiles: left.binaryFiles, binaryAdded: left.binaryAdded, binaryDeleted: left.binaryDeleted, binaryEdited: left.binaryEdited,
      excludedSameTagHistory: excludedSameTag.length, sidebarMatchesOverview: true,
      pendingCommits: expected.map((commit) => ({ hash: commit.hash.slice(0, 8), title: commit.title })) });
  }
  const renamed = changesRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", {
    cwd, workspaceId: playerWorkspace.id, scope: "workspace", workspaceName: "A collective without a system label", mode: "pending", limit: 1,
  }));
  assert.equal(renamed.unpushedCount, workspaceAudit.find((workspace) => workspace.id === playerWorkspace.id)!.ownedUnpushed);
  const empty = sidebarRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.sidebar", { items: [{ id: "validation-empty", name: "【玩家】", cwd }, { id: "validation-unlabelled", name: "No label", cwd }] }));
  assert(empty.items.every((item) => !item.error && item.unpushed === 0 && item.codeAdded === 0 && item.binaryFiles === 0), "unknown or empty Workspaces cannot fall back to tag/repository scope");
  await assert.rejects(client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", { cwd, scope: "workspace", workspaceName: "【玩家】" }));
  const workspaceAgents = await listWorkspaceAgents((options) => client.fetchAgents(options), playerWorkspace.id);
  const item = result.files.find((f) => f.revisions > 0);
  if (item) {
    const versions = historyRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.history", { cwd, path: item.historyPath, ref: result.head }));
    assert.equal(versions.total, item.revisions);
  }
  await assert.rejects(client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", { cwd: "Z:/missing-repository", scope: "repository" }));
  console.log(JSON.stringify({ pluginStatus: plugin.status, clientBundleBytes: Buffer.byteLength(catalog.clientBundle), root: result.root,
    changedFiles: result.totalFiles, workspaceAgentCount: workspaceAgents.length, filteringReusedScan: true,
    workspaceScope: "Workspace -> Agent -> Commit", allWorkspaceSidebarsMatch: true, workspaceRenamePreservesScope: true,
    emptyWorkspaceDoesNotFallBack: true, missingWorkspaceIdRejected: true, coldScanMs: coldMs, cachedFilterMs: hotMs,
    fileRevisionVerified: !!item, invalidRepositoryRejected: true, workspaceAudit }, null, 2));
} finally { await client.close(); }
