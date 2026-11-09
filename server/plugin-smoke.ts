// Native SDK/CLI validation only; this never opens or drives a client UI.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { changesRpc, historyRpc, sidebarRpc, extractTag } from "../shared/changes";
import { listWorkspaceAgents } from "../client/agents";
import { WorkspaceOwnership } from "./ownership";
import type { PaseoApi } from "@getpaseo/client";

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
  assert(!result.files.some((f) => f.category === "serialized" && f.added !== null));
  const binarySummary = result.summaries.find((s) => s.category === "binary")!;
  assert.equal(binarySummary.changed, binarySummary.addedFiles + binarySummary.deletedFiles + binarySummary.editedFiles);
  if (result.lfsSummary) {
    assert.equal(result.lfsSummary.changed, result.lfsSummary.addedFiles + result.lfsSummary.deletedFiles + result.lfsSummary.editedFiles);
    assert(result.lfsSummary.changed <= binarySummary.changed);
    const lfsFiles = changesRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", { ...request, fresh: false, category: "binary", lfsOnly: true }));
    assert(lfsFiles.files.every((f) => f.lfs && f.category === "binary"));
    assert.equal(lfsFiles.totalFiles, result.lfsSummary.changed);
  }
  const workspacePage = await client.fetchWorkspaces({ page: { limit: 200 } });
  const playerWorkspace = workspacePage.entries.find((w) => w.name === "【玩家】" && (w.workspaceDirectory || w.projectRootPath).replace(/\\/g, "/").toLowerCase() === result.root.toLowerCase());
  assert(playerWorkspace, "Expected the inspected repository's player workspace.");
  const workspaceId = playerWorkspace.id;
  const ownership = new WorkspaceOwnership();
  const retainedTitles = await ownership.titles({ agents: { list: (options) => client.fetchAgents(options) } } as Pick<PaseoApi, "agents">, workspaceId, cwd);
  const scope = changesRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", {
    cwd, workspaceId, scope: "workspace", workspaceName: "【玩家】", mode: "commit", limit: 10,
  }));
  assert(scope.commits.every((c) => c.title.startsWith("【玩家】") || retainedTitles.includes(c.title)));
  const tagOnly = changesRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", { cwd, scope: "workspace", workspaceName: "【玩家】", mode: "commit", limit: 100 }));
  assert(scope.unpushedCount >= tagOnly.unpushedCount);
  const pendingHashes = new Set(execFileSync("git", ["--no-optional-locks", "-c", `safe.directory=${scope.root}`, "-C", scope.root,
    "rev-list", scope.head, ...(scope.pushBase && scope.pushBase !== "全部远端分支" ? ["--not", scope.pushBase] : ["--not", "--remotes"])], { encoding: "utf8", windowsHide: true }).trim().split("\n").filter(Boolean));
  assert(scope.commits.every((c) => pendingHashes.has(c.hash)));
  assert.equal(scope.repositoryUnpushedCount, pendingHashes.size);
  assert.equal(scope.unpushedCount, scope.workspaceUnpushedCount);
  const page = await client.fetchAgents({ page: { limit: 100 }, filter: { includeArchived: false } });
  const target = page.entries.find(({ agent }) => agent.cwd.replace(/\\/g, "/").toLowerCase() === scope.root.toLowerCase() && agent.workspaceId);
  const workspaceAgents = target?.agent.workspaceId ? await listWorkspaceAgents((options) => client.fetchAgents(options), target.agent.workspaceId) : [];
  if (target) assert(workspaceAgents.some((a) => a.id === target.agent.id));
  const sidebar = sidebarRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.sidebar", { items: [
    { id: workspaceId, name: "【玩家】", cwd }, { id: "validation-ui", name: "【UI/UX】", cwd },
  ] }));
  assert(sidebar.items.every((i) => i.error === null));
  assert(sidebar.items.every((i) => i.binaryFiles === i.binaryAdded + i.binaryDeleted + i.binaryEdited));
  assert.equal(sidebar.items[0].unpushed, scope.workspaceUnpushedCount);
  const pendingOverview = changesRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", {
    cwd, workspaceId, scope: "workspace", workspaceName: "【玩家】", mode: "pending", limit: 1,
  }));
  const pendingCode = pendingOverview.summaries.find((s) => s.category === "code")!, pendingBinary = pendingOverview.summaries.find((s) => s.category === "binary")!;
  assert.equal(sidebar.items[0].codeAdded, pendingCode.added); assert.equal(sidebar.items[0].codeDeleted, pendingCode.deleted);
  assert.equal(sidebar.items[0].binaryFiles, pendingBinary.changed);
  assert.equal(sidebar.items[0].binaryAdded, pendingBinary.addedFiles); assert.equal(sidebar.items[0].binaryDeleted, pendingBinary.deletedFiles); assert.equal(sidebar.items[0].binaryEdited, pendingBinary.editedFiles);
  const allCommits = execFileSync("git", ["--no-optional-locks", "-c", "safe.directory=" + scope.root, "-C", cwd, "log", "--format=%H%x00%s", scope.head], { encoding: "utf8", windowsHide: true }).trimEnd().split("\n").map((line) => {
    const [hash, title] = line.split("\0"); return { hash, title };
  });
  const workspaceAudit = await Promise.all(workspacePage.entries.filter((w) => w.projectId === playerWorkspace.projectId && extractTag(w.name)).map(async (w) => {
    const titles = new Set(await ownership.titles({ agents: { list: (options) => client.fetchAgents(options) } } as Pick<PaseoApi, "agents">, w.id, w.workspaceDirectory || w.projectRootPath));
    const recovered = allCommits.filter((c) => extractTag(c.title) !== extractTag(w.name) && titles.has(c.title));
    return { workspace: w.name, recoveredHistory: recovered.length, recoveredUnpushed: recovered.filter((c) => pendingHashes.has(c.hash)).length,
      commits: recovered.map((c) => ({ hash: c.hash.slice(0, 8), title: c.title, unpushed: pendingHashes.has(c.hash) })) };
  }));
  const item = result.files.find((f) => f.revisions > 0);
  if (item) {
    const versions = historyRpc.output.parse(await client.invokePluginRpc("paseo-umbra-changes", "changes.history", { cwd, path: item.historyPath, ref: result.head }));
    assert.equal(versions.total, item.revisions);
  }
  await assert.rejects(client.invokePluginRpc("paseo-umbra-changes", "changes.snapshot", { cwd: "Z:/missing-repository", scope: "repository" }));
  console.log(JSON.stringify({ pluginStatus: plugin.status, clientBundleBytes: Buffer.byteLength(catalog.clientBundle), root: result.root,
    changedFiles: result.totalFiles, categories: result.summaries.filter((s) => s.changed), workspaceUnpushed: scope.unpushedCount, tagOnlyUnpushed: tagOnly.unpushedCount, crossTagRecovered: scope.unpushedCount - tagOnly.unpushedCount, retainedTitleCount: retainedTitles.length,
    repositoryUnpushed: scope.repositoryUnpushedCount, pushBase: scope.pushBase, workspaceAgentCount: workspaceAgents.length,
    filteringReusedScan: true, sidebarMatchesOverview: true, coldScanMs: coldMs, cachedFilterMs: hotMs, sidebarStats: sidebar.items, lfsSummary: result.lfsSummary,
    fileRevisionVerified: !!item, invalidRepositoryRejected: true, workspaceAudit }, null, 2));
} finally { await client.close(); }
