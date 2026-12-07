import { extname } from "node:path";
import { agentCommitTitles, extractTag, gitSnapshotCacheMs, requestSchema, type Category, type ChangedFile, type ChangesRequest, type Commit, type Snapshot } from "../shared/changes";
import { blobInfo, checkedPath, diskInfo, git, lfsAttributes, repository } from "./git";
import { AsyncCache } from "./cache";

type LogCommit = Commit & { parents: string[] };
type TaskChangeScope = { name: string; hashes: string[]; titles: string[] };
type ScopedRequest = ChangesRequest & { workspaceAgentTitles?: string[]; task?: TaskChangeScope };
type Change = { path: string; oldPath: string | null; status: ChangedFile["status"]; added: number | null; deleted: number | null };
const histories = new Map<string, Promise<Commit[]>>();
const logs = new Map<string, Promise<LogCommit[]>>();
const scopePaths = new Map<string, Promise<Set<string>>>();
const versionedAssets = new Set([".unity", ".prefab", ".asset", ".mat", ".anim", ".controller", ".overridecontroller", ".terrainlayer", ".mask", ".playable", ".mixer", ".shadergraph", ".shadersubgraph", ".spriteatlas", ".spriteatlasv2", ".rendertexture", ".lighting", ".preset", ".guiskin", ".flare", ".physicmaterial", ".physicsmaterial2d", ".giparams", ".signal", ".mesh", ".navmesh"]);
const binaries = new Set([".fbx", ".blend", ".obj", ".png", ".tga", ".jpg", ".jpeg", ".webp", ".exr", ".hdr", ".psd", ".tif", ".tiff", ".wav", ".ogg", ".mp3", ".mp4", ".mov", ".dll", ".exe", ".pdb", ".zip", ".7z", ".ttf", ".otf", ".pdf", ".cubemap", ".unitypackage", ".svg", ".gif", ".bmp", ".ico", ".bytes", ".bin", ".dat"]);
async function mapFiles<T, U>(items: T[], fn: (item: T) => Promise<U>): Promise<U[]> {
  const result = new Array<U>(items.length); let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(8, items.length) }, async () => {
    while (cursor < items.length) { const index = cursor++; result[index] = await fn(items[index]); }
  }));
  return result;
}
export function classify(path: string, binary: boolean, lfs = false): Category {
  const ext = extname(path).toLowerCase();
  // Review semantics: Unity YAML/JSON assets are versioned as whole assets, without line statistics.
  return binary || lfs || versionedAssets.has(ext) || binaries.has(ext) ? "binary" : "code";
}

function changeType(value: string): ChangedFile["status"] {
  return ({ A: "added", D: "deleted", R: "renamed", U: "conflict", T: "typechanged" } as const)[value[0] as "A"] ?? "modified";
}
export function parseNames(value: string): Map<string, Change> {
  const pieces = value.split("\0"), result = new Map<string, Change>();
  for (let i = 0; i < pieces.length && pieces[i];) {
    const state = pieces[i++], first = pieces[i++];
    if (first === undefined) break;
    const rename = state.startsWith("R") || state.startsWith("C"), path = rename ? pieces[i++] : first;
    result.set(path, { path, oldPath: rename ? first : null, status: changeType(state), added: 0, deleted: 0 });
  }
  return result;
}
export function applyNumstat(changes: Map<string, Change>, value: string): void {
  const pieces = value.split("\0");
  for (let i = 0; i < pieces.length && pieces[i];) {
    const record = pieces[i++], match = record.match(/^([^\t]+)\t([^\t]+)\t([\s\S]*)$/);
    if (!match) continue;
    let path = match[3];
    if (!path) { i++; path = pieces[i++]; }
    const change = changes.get(path);
    if (change) { change.added = match[1] === "-" ? null : Number(match[1]); change.deleted = match[2] === "-" ? null : Number(match[2]); }
  }
}
async function log(root: string, head: string): Promise<LogCommit[]> {
  const key = `${root}\0${head}`;
  let pending = logs.get(key);
  if (!pending) {
    pending = git(root, ["log", "--format=%H%x00%P%x00%cs%x00%s", head]).then((text) => text.trimEnd().split("\n").filter(Boolean).map((line) => {
      const [hash, parent, date, title] = line.split("\0"); return { hash, parents: parent ? parent.split(" ") : [], date, title };
    }));
    if (logs.size > 20) logs.clear();
    logs.set(key, pending);
  }
  return pending;
}
export function selectCommits(all: LogCommit[], input: Pick<ScopedRequest, "scope" | "agentTitle" | "workspaceName" | "workspaceId" | "workspaceAgentTitles" | "task">): { commits: LogCommit[]; missing: string[]; tag: string | null } {
  const tag = extractTag(input.workspaceName);
  if (input.scope === "repository") return { commits: all, missing: [], tag };
  if (input.scope === "workspace") {
    if (!input.workspaceId) throw new Error("请选择 Workspace；提交归属需要 Workspace ID。");
    const titles = new Set(input.workspaceAgentTitles ?? []);
    return { commits: all.filter((c) => titles.has(c.title)), missing: [], tag };
  }
  if (input.task) {
    const hashes = new Set(input.task.hashes);
    const subjects = new Map(input.task.titles.map(title => [title, 0]));
    for (const commit of all) {
      const count = subjects.get(commit.title);
      if (count !== undefined) subjects.set(commit.title, count + 1);
    }
    return { commits: all.filter(commit => hashes.has(commit.hash) || subjects.get(commit.title) === 1), missing: [], tag };
  }
  const titles = agentCommitTitles(input.agentTitle);
  if (!titles.length) throw new Error("请选择 Agent。");
  const set = new Set(titles);
  return { commits: all.filter((c) => set.has(c.title)), missing: titles.filter((t) => !all.some((c) => c.title === t)), tag };
}
async function unpublished(root: string, head: string): Promise<{ hashes: Set<string>; base: string | null; notice: string | null }> {
  let upstream: string | null = null;
  try { upstream = (await git(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"])).trim() || null; } catch { /* Untracked branch. */ }
  if (upstream) {
    const hashes = new Set((await git(root, ["rev-list", head, "--not", upstream])).trim().split("\n").filter(Boolean));
    return { hashes, base: upstream, notice: null };
  }
  const remotes = (await git(root, ["for-each-ref", "--format=%(refname)", "refs/remotes/"])).trim();
  if (remotes) {
    return { hashes: new Set((await git(root, ["rev-list", head, "--not", "--remotes"])).trim().split("\n").filter(Boolean)),
      base: "全部远端分支", notice: "未设置跟踪分支，按本地保存的全部远端分支排除已 Push 提交。" };
  }
  return { hashes: new Set((await git(root, ["rev-list", head])).trim().split("\n").filter(Boolean)), base: null,
    notice: "尚无远端跟踪记录，当前分支的提交均按未 Push 统计。" };
}
async function pathsOf(root: string, commits: LogCommit[]): Promise<Set<string>> {
  const key = `${root}\0${commits.map((c) => c.hash).join(",")}`;
  let pending = scopePaths.get(key);
  if (!pending) {
    pending = (async () => {
      const paths = new Set<string>();
      // diff-tree stdin avoids Windows command-line length limits for long histories.
      if (commits.length) {
        const data = await git(root, ["diff-tree", "--stdin", "--root", "--no-commit-id", "-r", "--name-only", "-z", "--no-renames"], commits.map((c) => c.hash).join("\n") + "\n");
        for (const path of data.split("\0")) if (path) paths.add(path);
      }
      return paths;
    })();
    if (scopePaths.size > 30) scopePaths.clear();
    scopePaths.set(key, pending);
  }
  return pending;
}
async function fileHistory(root: string, head: string, path: string): Promise<Commit[]> {
  const key = `${root}\0${head}\0${path}`;
  let pending = histories.get(key);
  if (!pending) {
    pending = git(root, ["log", "--follow", "--no-merges", "--format=%H%x00%cs%x00%s", head, "--", path]).then((text) => text.trimEnd().split("\n").filter(Boolean).map((line) => {
      const [hash, date, title] = line.split("\0"); return { hash, date, title };
    }));
    if (histories.size > 6000) histories.clear();
    histories.set(key, pending);
  }
  return pending;
}
async function workingStatus(root: string): Promise<Map<string, { xy: string; oldPath: string | null }>> {
  const raw = (await git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"])).split("\0");
  const result = new Map<string, { xy: string; oldPath: string | null }>();
  for (let i = 0; i < raw.length && raw[i];) {
    const row = raw[i++], xy = row.slice(0, 2), path = row.slice(3), renamed = /[RC]/.test(xy);
    result.set(path, { xy, oldPath: renamed ? raw[i++] : null });
  }
  return result;
}
async function diffChanges(root: string, base: string, target?: string): Promise<Map<string, Change>> {
  const revisions = target ? [base, target] : [base];
  const [names, stats] = await Promise.all([
    git(root, ["diff", "--no-ext-diff", "--no-textconv", "--name-status", "-z", "-M", ...revisions, "--"]),
    git(root, ["diff", "--no-ext-diff", "--no-textconv", "--numstat", "-z", "-M", ...revisions, "--"]),
  ]);
  const changes = parseNames(names); applyNumstat(changes, stats); return changes;
}
async function pendingWorktree(root: string, head: string, pending: Awaited<ReturnType<typeof unpublished>>, currentChanges: Map<string, Change>) {
  if (!pending.hashes.size) return { base: head, changes: currentChanges };
  let base: string;
  if (pending.base && pending.base !== "全部远端分支") {
    base = (await git(root, ["merge-base", head, pending.base])).trim();
  } else {
    const lineage = (await git(root, ["rev-list", "--first-parent", head])).trim().split("\n");
    base = lineage.find(hash => !pending.hashes.has(hash)) ?? (await git(root, ["hash-object", "-t", "tree", "--stdin"], "")).trim();
  }
  return { base, changes: base === head ? currentChanges : await diffChanges(root, base) };
}
async function scanRepository(cwd: string) {
  const root = await repository(cwd);
  let head: string;
  try { head = (await git(root, ["rev-parse", "--verify", "HEAD"])).trim(); }
  catch { throw new Error("仓库尚无 Commit，先建立初始提交后即可查看版本。"); }
  const [all, branch, shallow, statuses, currentChanges, pending] = await Promise.all([
    log(root, head), git(root, ["rev-parse", "--abbrev-ref", "HEAD"]), git(root, ["rev-parse", "--is-shallow-repository"]), workingStatus(root), diffChanges(root, head), unpublished(root, head),
  ]);
  const lfs = await lfsAttributes(root, [...statuses.keys()]);
  // Every workspace in this worktree compares against the same unpublished base.
  let sharedPending: ReturnType<typeof pendingWorktree> | undefined;
  const getPending = () => sharedPending ??= pendingWorktree(root, head, pending, currentChanges).catch(error => {
    sharedPending = undefined;
    throw error;
  });
  return { root, head, all, branch, shallow, statuses, currentChanges, pending, lfs, getPending };
}
const repositoryCache = new AsyncCache<Awaited<ReturnType<typeof scanRepository>>>(gitSnapshotCacheMs, 12);
type Dataset = Omit<Snapshot, "totalFiles" | "offset" | "hasMore">;
const datasetCache = new AsyncCache<Dataset>(gitSnapshotCacheMs, 40);
function getDataset(input: ScopedRequest): Promise<Dataset> {
  const key = JSON.stringify([input.cwd, input.workspaceId, input.workspaceAgentTitles, input.scope, input.workspaceName, input.agentTitle, input.task, input.mode, input.commit, input.includeUnchanged, input.pinned]);
  return datasetCache.get(key, () => collectDataset(input), input.fresh);
}
async function collectDataset(input: ScopedRequest): Promise<Dataset> {
  const repositoryState = await repositoryCache.get(input.cwd, () => scanRepository(input.cwd), input.fresh);
  const { root, head, all, branch, shallow, statuses, pending, currentChanges } = repositoryState;
  const selected = selectCommits(all, input), commits = selected.commits.filter((c) => pending.hashes.has(c.hash));
  let commit: LogCommit | null = null, base = head, changes = new Map(currentChanges);
  if (input.mode === "commit") {
    if (input.pinned) {
      if (input.scope !== "repository" || !input.commit || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.commit)) throw Error("无效的 Flow 提交记录");
      const line = await git(root, ["show", "-s", "--format=%H%x00%P%x00%cs%x00%s", input.commit]);
      const [hash, parents, date, title] = line.trimEnd().split("\0");
      if (hash !== input.commit) throw Error("提交身份不匹配");
      commit = {hash, parents:parents.split(" ").filter(Boolean), date, title};
    } else {
      if (input.commit && !selected.commits.some((c) => c.hash === input.commit)) throw new Error("该 Commit 不在当前查看范围内，请重新选择。");
      commit = commits.find((c) => c.hash === input.commit) ?? commits[0] ?? null;
    }
    if (commit) {
      base = commit.parents[0] ?? (await git(root, ["hash-object", "-t", "tree", "--stdin"], "")).trim();
      changes = await diffChanges(root, base, commit.hash);
    } else changes = new Map();
  }
  if (input.mode === "pending") {
    const worktree = await repositoryState.getPending();
    base = worktree.base;
    changes = new Map(worktree.changes);
  }
  const paths = input.mode !== "commit" && input.scope !== "repository" ? await pathsOf(root, selected.commits) : null;
  if (input.mode !== "commit") for (const [path, status] of statuses) {
    if (status.xy === "??") changes.set(path, { path, oldPath: null, status: "added", added: null, deleted: null });
    else if (status.xy.includes("U") || ["AA", "DD"].includes(status.xy)) {
      changes.set(path, { path, oldPath: null, status: "conflict", added: null, deleted: null });
    }
  }
  if (input.mode === "working" && input.includeUnchanged) {
    for (const path of (await git(root, ["ls-files", "-z"])).split("\0")) if (path && !changes.has(path)) {
      changes.set(path, { path, oldPath: null, status: "unchanged", added: 0, deleted: 0 });
    }
  }
  const allFiles = (await mapFiles([...changes.values()].filter((c) => !paths || paths.has(c.path) || (!!c.oldPath && paths.has(c.oldPath))), async (change): Promise<ChangedFile | null> => {
    const work = statuses.get(change.path), isWorking = input.mode !== "commit", previousPath = change.oldPath ?? change.path;
    if (isWorking && change.status === "unchanged") {
      const disk = await diskInfo(root, change.path);
      const category = classify(change.path, disk?.binary ?? false, !!disk?.lfs || repositoryState.lfs.paths.has(change.path));
      return { path: change.path, oldPath: null, category,
        status: "unchanged", workingChanged: false, staged: !!work && work.xy[0] !== " " && work.xy[0] !== "?", untracked: false, added: category === "code" ? 0 : null, deleted: category === "code" ? 0 : null,
        beforeBytes: disk?.bytes ?? null, afterBytes: disk?.bytes ?? null, lfs: !!disk?.lfs || repositoryState.lfs.paths.has(change.path), revisions: 0, historyPath: change.path };
    }
    const before = change.status === "added" ? null : await blobInfo(root, base, previousPath);
    const after = isWorking ? await diskInfo(root, change.path, before?.lfs) : commit && change.status !== "deleted" ? await blobInfo(root, commit.hash, change.path) : null;
    const lfs = !!(before?.lfs || after?.lfs) || isWorking && (repositoryState.lfs.paths.has(change.path) || !!change.oldPath && repositoryState.lfs.paths.has(change.oldPath));
    // With clean filters disabled, a materialized LFS object differs from its pointer in raw Git.
    const equivalent = isWorking && !!before?.lfs && after?.oid === before.oid;
    if (equivalent && !input.includeUnchanged) return null;
    const state = equivalent ? "unchanged" : change.status;
    const category = classify(change.path, change.added === null && !work?.xy.includes("?") || !!(after && "binary" in after && after.binary), lfs);
    let added = change.added, deleted = change.deleted;
    if (category !== "code") { added = null; deleted = null; }
    else if (work?.xy === "??" && after) {
      // Only count a bounded code file; asset and binary contents are never read as lines.
      if (after.bytes <= 8 * 1024 * 1024) {
        const { readFile } = await import("node:fs/promises");
        const text = await readFile(await checkedPath(root, change.path), "utf8");
        added = text.length ? text.split("\n").length - (text.endsWith("\n") ? 1 : 0) : 0; deleted = 0;
      }
    }
    let workingChanged = equivalent ? false : currentChanges.has(change.path) || work?.xy === "??" || change.status === "conflict";
    if (!isWorking && workingChanged) {
      const currentHead = await blobInfo(root, head, change.path);
      if (currentHead?.lfs) workingChanged = (await diskInfo(root, change.path, true))?.oid !== currentHead.oid;
    }
    return { path: change.path, oldPath: change.oldPath, category, status: state,
      workingChanged,
      staged: !!work && work.xy[0] !== " " && work.xy[0] !== "?", untracked: work?.xy === "??",
      added, deleted, beforeBytes: state === "added" ? 0 : before?.bytes ?? null, afterBytes: state === "deleted" ? 0 : after?.bytes ?? null,
      lfs, revisions: 0, historyPath: change.status === "deleted" || isWorking && !!change.oldPath ? previousPath : change.path };
  })).filter((f): f is ChangedFile => !!f);
  const categories: Category[] = ["code", "binary"];
  const summaries = categories.map((category) => summarizeFiles(category, allFiles.filter((f) => f.category === category)));
  const lfsSummary = repositoryState.lfs.enabled || allFiles.some((f) => f.lfs) ? summarizeFiles("binary", allFiles.filter((f) => f.category === "binary" && f.lfs)) : null;
  const workspaceCommits = input.workspaceId ? selectCommits(all, { ...input, scope: "workspace" }).commits : null;
  const notices = [];
  if (input.scope === "workspace") notices.push("归属按 Workspace → Agent → Commit 汇总，包含归档会话；提交标签仅用于展示。左侧统计与右侧 Workspace 总览使用同一份数据。");
  if (input.scope === "workspace" && !selected.commits.length) notices.push("当前 Workspace 暂无已关联的 Agent 提交记录。");
  if (pending.notice) notices.push(pending.notice);
  if (input.scope !== "repository" && input.mode === "working") notices.push("工作副本按范围内 Commit 涉及的文件路径筛选；新文件提交后会进入对应范围。");
  if (shallow.trim() === "true") notices.push("浅克隆：版本数只包含本机已获取的历史。");
  if (input.includeUnchanged) notices.push("未更改表示内容与 HEAD 一致；版本数按当前分支文件历史计数，跟随重命名，不含合并提交。");
  if (input.task) notices.push("包含 Flow 节点交付记录和该节点 Agent 及其子代理在当前分支能唯一匹配的提交。工作副本按这些提交涉及的文件统计。");
  else if (input.scope === "agent" && !selected.commits.length) notices.push("当前 Agent 标题尚未匹配到仓库中的提交记录。");
  return { root, branch: branch.trim(), head, sampledAt: new Date().toISOString(), tag: selected.tag,
    ...(input.task && { taskName: input.task.name }),
    commits: commits.slice(0, 300), missingTitles: selected.missing, selectedCommit: commit,
    unpushedCount: commits.length, repositoryUnpushedCount: all.filter((c) => pending.hashes.has(c.hash)).length,
    workspaceUnpushedCount: workspaceCommits ? workspaceCommits.filter((c) => pending.hashes.has(c.hash)).length : null, pushBase: pending.base,
    baseline: commit ? `${base.slice(0, 8)} → ${commit.hash.slice(0, 8)}` : input.mode === "commit" ? "当前范围没有未 Push 的 Commit" : input.mode === "pending" ? "未提交修改 + 已提交未 Push 的净变化" : "HEAD → 未提交修改（含暂存与未跟踪文件）",
    baseRef: base, summaries, lfsSummary, files: allFiles, shallow: shallow.trim() === "true", notices };
}
function summarizeFiles(category: Category, all: ChangedFile[]) {
  const files = all.filter((f) => f.status !== "unchanged"), measured = files.filter((f) => f.beforeBytes !== null && f.afterBytes !== null);
  return { category, files: all.length, changed: files.length,
    added: files.reduce((a, f) => a + (f.added ?? 0), 0), deleted: files.reduce((a, f) => a + (f.deleted ?? 0), 0),
    addedFiles: files.filter((f) => f.status === "added").length, deletedFiles: files.filter((f) => f.status === "deleted").length,
    editedFiles: files.filter((f) => f.status !== "added" && f.status !== "deleted").length,
    beforeBytes: measured.length ? measured.reduce((a, f) => a + f.beforeBytes!, 0) : files.length ? null : 0,
    afterBytes: measured.length ? measured.reduce((a, f) => a + f.afterBytes!, 0) : files.length ? null : 0, measuredFiles: measured.length };
}
export async function snapshot(input: ChangesRequest, workspaceAgentTitles: string[] = [], task?: TaskChangeScope): Promise<Snapshot> {
  const data = await getDataset({ ...input, workspaceAgentTitles, task }), search = input.search.toLowerCase();
  const categories: Category[] = ["code", "binary"];
  const filtered = data.files.filter((f) => (!input.category || f.category === input.category) && (!input.lfsOnly || f.lfs) && f.path.toLowerCase().includes(search));
  if (input.summaryOnly) return { ...data, files: [], totalFiles: filtered.length, offset: input.offset, hasMore: input.offset < filtered.length };
  filtered.sort((a, b) => Number(a.status === "unchanged") - Number(b.status === "unchanged") || categories.indexOf(a.category) - categories.indexOf(b.category) || a.path.localeCompare(b.path));
  const files = filtered.slice(input.offset, input.offset + input.limit).map((f) => ({ ...f }));
  await mapFiles(files, async (f) => {
    f.revisions = (await fileHistory(data.root, data.selectedCommit?.hash ?? data.head, f.historyPath)).length;
    if (f.status === "unchanged") f.lfs = (await blobInfo(data.root, data.head, f.path))?.lfs ?? f.lfs;
  });
  return { ...data, files, totalFiles: filtered.length, offset: input.offset, hasMore: input.offset + files.length < filtered.length };
}
export async function sidebar(input: { items: Array<{ id: string; name: string; cwd: string }> }, workspaceTitles: Record<string, string[]> = {}) {
  const items = await mapFiles(input.items, async (item) => {
    try {
      const data = await getDataset({ ...requestSchema.parse({ cwd: item.cwd, workspaceId: item.id, scope: "workspace", workspaceName: item.name, mode: "pending" }), workspaceAgentTitles: workspaceTitles[item.id] ?? [] });
      const files = data.files;
      const code = files.filter((f) => f.category === "code" && f.status !== "unchanged"), binary = files.filter((f) => f.category === "binary" && f.status !== "unchanged");
      const complete = binary.every((f) => f.beforeBytes !== null && f.afterBytes !== null);
      return { id: item.id, codeAdded: code.reduce((n, f) => n + (f.added ?? 0), 0), codeDeleted: code.reduce((n, f) => n + (f.deleted ?? 0), 0),
        binaryFiles: binary.length, binaryAdded: binary.filter((f) => f.status === "added").length, binaryDeleted: binary.filter((f) => f.status === "deleted").length,
        binaryEdited: binary.filter((f) => f.status !== "added" && f.status !== "deleted").length,
        binaryBefore: complete ? binary.reduce((n, f) => n + f.beforeBytes!, 0) : null,
        binaryAfter: complete ? binary.reduce((n, f) => n + f.afterBytes!, 0) : null,
        unpushed: data.unpushedCount, error: null };
    } catch (error) { return { id: item.id, codeAdded: 0, codeDeleted: 0, binaryFiles: 0, binaryAdded: 0, binaryDeleted: 0, binaryEdited: 0, binaryBefore: null, binaryAfter: null, unpushed: 0, error: (error as Error).message }; }
  });
  return { items, sampledAt: new Date().toISOString() };
}
export async function history(input: { cwd: string; path: string; ref: string }) {
  const root = await repository(input.cwd); await checkedPath(root, input.path);
  if (input.ref !== "HEAD" && !/^[a-f0-9]{40,64}$/.test(input.ref)) throw new Error("版本引用无效。");
  const head = (await git(root, ["rev-parse", "--verify", input.ref])).trim();
  const commits = await fileHistory(root, head, input.path);
  return { revisions: commits.slice(0, 200).map((c, i) => ({ ...c, revision: commits.length - i })), total: commits.length,
    shallow: (await git(root, ["rev-parse", "--is-shallow-repository"])).trim() === "true" };
}
export async function diff(input: { cwd: string; path: string; commit: string | null; base?: string | null }) {
  const root = await repository(input.cwd); await checkedPath(root, input.path);
  if (input.commit && !/^[a-f0-9]{40,64}$/.test(input.commit)) throw new Error("Commit 无效。");
  if (input.base && !/^[a-f0-9]{40,64}$/.test(input.base)) throw new Error("比较基线无效。");
  const current = await diskInfo(root, input.path);
  if (classify(input.path, current?.binary ?? false, current?.lfs ?? false) === "binary") {
    return { text: "二进制资产按 A/D/E 与版本历史追踪，不显示文本行差异。", truncated: false };
  }
  let text = input.commit ? await git(root, ["show", "--format=", "--no-ext-diff", "--no-textconv", "--no-renames", input.commit, "--", input.path]) :
    await git(root, ["diff", "--no-ext-diff", "--no-textconv", input.base ?? "HEAD", "--", input.path]);
  if (!text && !input.commit) {
    const entry = (await workingStatus(root)).get(input.path), disk = await diskInfo(root, input.path);
    if (entry?.xy === "??" && disk && !disk.binary && disk.bytes <= 256 * 1024) {
      const { readFile } = await import("node:fs/promises");
      const contents = await readFile(await checkedPath(root, input.path), "utf8");
      text = `--- /dev/null\n+++ b/${input.path}\n` + contents.split("\n").map((line) => `+${line}`).join("\n");
    }
  }
  return { text: text.slice(0, 80_000) || "无文本差异；新文件、二进制和资产状态请查看文件信息。", truncated: text.length > 80_000 };
}
