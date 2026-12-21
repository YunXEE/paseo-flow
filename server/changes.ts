import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { inCommitScope, type Claim, type Declaration } from "../shared/flow";
import type { ChangedFile, ChangesSummary, DeclaredPath, NodeChanges } from "../shared/changes";
import { gitSnapshotCacheMs } from "../shared/changes";
import { AsyncCache } from "./cache";
import { blobInfo, checkedPath, diskInfo, git, lfsAttributes, repository } from "./git";

type Change = { path: string; oldPath: string | null; status: ChangedFile["status"]; added: number | null; deleted: number | null };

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
async function mapFiles<T, U>(items: readonly T[], fn: (item: T) => Promise<U>): Promise<U[]> {
  const result = new Array<U>(items.length); let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(8, items.length) }, async () => {
    while (cursor < items.length) { const index = cursor++; result[index] = await fn(items[index]); }
  }));
  return result;
}
async function diffChanges(root: string, base: string, target?: string, paths: readonly string[] = []): Promise<Map<string, Change>> {
  const revisions = target ? [base, target] : [base];
  const [names, stats] = await Promise.all([
    git(root, ["diff", "--no-ext-diff", "--no-textconv", "--name-status", "-z", "-M", ...revisions, "--", ...paths]),
    git(root, ["diff", "--no-ext-diff", "--no-textconv", "--numstat", "-z", "-M", ...revisions, "--", ...paths]),
  ]);
  const changes = parseNames(names); applyNumstat(changes, stats); return changes;
}
async function untracked(root: string, paths: readonly string[] = []) {
  return (await git(root, ["ls-files", "-z", "--others", "--exclude-standard", "--", ...paths])).split("\0").filter(Boolean);
}
async function emptyTree(root: string) { return (await git(root, ["hash-object", "-t", "tree", "--stdin"], "")).trim(); }

/**
 * Describes changed files. A file Git LFS manages reports its size before and after, never its lines; a materialized
 * LFS object that matches its pointer is not a change.
 */
async function describe(root: string, changes: Change[], base: string, target: string | null, lfsPaths: Set<string>): Promise<ChangedFile[]> {
  const files = await mapFiles(changes, async (change): Promise<ChangedFile | null> => {
    const before = change.status === "added" ? null : await blobInfo(root, base, change.oldPath ?? change.path);
    const after = change.status === "deleted" ? null : target ? await blobInfo(root, target, change.path) : await diskInfo(root, change.path, !!before?.lfs);
    const lfs = !!(before?.lfs || after?.lfs) || lfsPaths.has(change.path) || (!!change.oldPath && lfsPaths.has(change.oldPath));
    if (!target && before?.lfs && after?.oid === before.oid) return null;
    let { added, deleted } = change;
    if (lfs) { added = null; deleted = null; }
    else if (!target && change.status === "added" && after && added === null && !("binary" in after && after.binary) && after.bytes <= 8 * 1024 * 1024) {
      const text = await readFile(await checkedPath(root, change.path), "utf8");
      added = text.length ? text.split("\n").length - (text.endsWith("\n") ? 1 : 0) : 0; deleted = 0;
    }
    return { path: change.path, oldPath: change.oldPath, status: change.status, added, deleted, lfs,
      beforeBytes: change.status === "added" ? 0 : before?.bytes ?? null, afterBytes: change.status === "deleted" ? 0 : after?.bytes ?? null };
  });
  return files.filter((file): file is ChangedFile => !!file).sort((a, b) => a.path.localeCompare(b.path));
}

/** The uncommitted changes under `paths`, untracked files included. */
export async function uncommittedChanges(root: string, paths: readonly string[]) {
  if (!paths.length) return [];
  let head: string;
  try { head = (await git(root, ["rev-parse", "--verify", "HEAD"])).trim(); } catch { head = await emptyTree(root); }
  const changes = await diffChanges(root, head, undefined, paths);
  for (const path of await untracked(root, paths)) changes.set(path, { path, oldPath: null, status: "added", added: null, deleted: null });
  const lfs = await lfsAttributes(root, [...changes.keys()]);
  return describe(root, [...changes.values()], head, null, lfs.paths);
}

/** The files one delivered commit changed. */
export async function commitFiles(root: string, hash: string) {
  const line = (await git(root, ["show", "-s", "--format=%H%x00%P", hash])).trim();
  const [full, parents] = line.split("\0");
  if (full !== hash) throw Error("提交身份不匹配");
  const base = parents.split(" ").filter(Boolean)[0] ?? await emptyTree(root);
  const changes = [...(await diffChanges(root, base, hash)).values()];
  const shown = changes.slice(0, 300);
  return { files: await describe(root, shown, base, hash, new Set()), truncated: changes.length > shown.length };
}

const histories = new AsyncCache<{ hash: string; date: string; title: string }[]>(gitSnapshotCacheMs, 400);
function fileHistory(root: string, head: string, path: string) {
  return histories.get(JSON.stringify([root, head, path]), async () => (await git(root,
    ["log", "--follow", "--no-merges", "--format=%H%x00%cI%x00%s", head, "--", path])).trimEnd().split("\n").filter(Boolean).map(line => {
    const [hash, date, title] = line.split("\0"); return { hash, date, title };
  }));
}

/**
 * A file's text diff in a commit, or of the working tree against `against` (HEAD by default), and the commits that
 * changed it. LFS files show no text.
 */
export async function fileDetail(root: string, path: string, commit: string | null, against?: string) {
  await checkedPath(root, path);
  const ref = commit ?? "HEAD";
  let head: string | null = null;
  try { head = (await git(root, ["rev-parse", "--verify", ref])).trim(); } catch { /* No commit yet. */ }
  const commits = head ? await fileHistory(root, head, path) : [];
  const history = commits.slice(0, 200).map((entry, index) => ({ ...entry, revision: commits.length - index }));
  const [disk, stored, attributes] = await Promise.all([commit ? null : diskInfo(root, path), head ? blobInfo(root, head, path) : null, lfsAttributes(root, [path])]);
  const lfs = !!disk?.lfs || !!stored?.lfs || attributes.paths.has(path);
  if (lfs || disk?.binary) return { text: null, truncated: false, lfs, history, total: commits.length };
  let text = commit ? await git(root, ["show", "--format=", "--no-ext-diff", "--no-textconv", "--no-renames", commit, "--", path]) :
    against ?? head ? await git(root, ["diff", "--no-ext-diff", "--no-textconv", (against ?? head)!, "--", path]) : "";
  if (!text && !commit && disk && disk.bytes <= 256 * 1024 && (await untracked(root, [path])).includes(path)) {
    const contents = await readFile(await checkedPath(root, path), "utf8");
    text = `--- /dev/null\n+++ b/${path}\n` + contents.split("\n").map(line => `+${line}`).join("\n");
  }
  return { text: text.slice(0, 80_000), truncated: text.length > 80_000, lfs, history, total: commits.length };
}

/** Titles and dates of recorded commits. A commit missing from this checkout keeps its hash. */
export async function commitRows(root: string, hashes: readonly string[]) {
  const known = new Map<string, { title: string; date: string }>();
  const unique = [...new Set(hashes)];
  for (const hash of unique) {
    try {
      const [full, date, title] = (await git(root, ["show", "-s", "--format=%H%x00%cI%x00%s", hash])).trim().split("\0");
      if (full === hash) known.set(hash, { title, date });
    } catch { /* Not in this checkout. */ }
  }
  return (hash: string) => ({ hash, title: known.get(hash)?.title ?? "", date: known.get(hash)?.date ?? "", missing: !known.has(hash) });
}

/** The declared paths of a node with what the host that started the run decided about each. */
export async function declaredPaths(root: string | null, declaration: Declaration | undefined, claims: readonly Claim[],
  locks: readonly string[], nameOf: (claim: Claim) => { name: string; host?: string; elsewhere: boolean }): Promise<DeclaredPath[]> {
  if (!declaration) return [];
  const paths = declaration.paths.map(entry => entry.path);
  const lfs = root ? await lfsAttributes(root, paths).catch(() => ({ paths: new Set<string>() })) : { paths: new Set<string>() };
  return mapFiles(paths, async path => {
    const claim = claims.find(entry => entry.path === path);
    let directory = false;
    if (root) try { directory = (await stat(await checkedPath(root, path))).isDirectory(); } catch { /* A file it will add. */ }
    return { path, status: claim?.status ?? "pending", ...(claim?.since && { since: claim.since }),
      ...(claim?.holder && { holder: nameOf(claim) }), ...(claim?.position && { position: claim.position }),
      directory, lfs: !directory && lfs.paths.has(path),
      locked: locks.some(lock => directory ? inCommitScope(lock, [path]) : lock === path) };
  });
}

/** Commits recorded for each delivery, newest first. */
export function deliveryRounds(commits: readonly { hash: string; visit: number }[], pending?: { visit: number; commits?: readonly { hash: string }[] }) {
  const rounds = new Map<number, { visit: number; pending: boolean; hashes: string[] }>();
  for (const commit of commits) {
    const round = rounds.get(commit.visit) ?? { visit: commit.visit, pending: false, hashes: [] };
    if (!round.hashes.includes(commit.hash)) round.hashes.push(commit.hash);
    rounds.set(commit.visit, round);
  }
  if (pending?.commits?.length) {
    const round = rounds.get(pending.visit) ?? { visit: pending.visit, pending: true, hashes: [] };
    round.pending = true;
    for (const commit of pending.commits) if (!round.hashes.includes(commit.hash)) round.hashes.push(commit.hash);
    rounds.set(pending.visit, round);
  }
  return [...rounds.values()].sort((a, b) => b.visit - a.visit);
}

/** Reads 节点更改 for a node working in `directory`. */
export async function readNodeChanges(directory: string | null, input: {
  claims: boolean; lfs: boolean; holdMinutes: number; declaration?: Declaration; claimsTable: readonly Claim[]; locks: readonly string[];
  lfsError?: string; commits: readonly { hash: string; visit: number }[]; pending?: { visit: number; commits?: readonly { hash: string }[] };
  nameOf: (claim: Claim) => { name: string; host?: string; elsewhere: boolean };
}): Promise<NodeChanges> {
  const result: NodeChanges = { claims: input.claims, lfs: input.lfs, holdMinutes: input.holdMinutes, root: null, branch: null,
    declared: [], lfsError: input.lfsError ?? null, uncommitted: [], rounds: [], error: null };
  let root: string | null = null;
  try {
    if (!directory) throw Error("节点工作区目录不可用");
    root = await repository(directory);
    result.root = root;
    result.branch = (await git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim() || null;
  } catch (error) { result.error = error instanceof Error ? error.message : String(error); }
  if (input.claims) {
    result.declared = await declaredPaths(root, input.declaration, input.claimsTable, input.locks, input.nameOf);
    if (root && input.declaration?.paths.length) {
      try { result.uncommitted = await uncommittedChanges(root, input.declaration.paths.map(entry => entry.path)); }
      catch (error) { result.error ??= error instanceof Error ? error.message : String(error); }
    }
  }
  const rounds = deliveryRounds(input.commits, input.pending);
  const row = root ? await commitRows(root, rounds.flatMap(round => round.hashes)) : (hash: string) => ({ hash, title: "", date: "", missing: true });
  result.rounds = rounds.map(round => ({ visit: round.visit, pending: round.pending, commits: round.hashes.map(row) }));
  return result;
}

const hasRef = (root: string, ref: string) => git(root, ["rev-parse", "--verify", "--quiet", ref + "^{commit}"]).then(() => true, () => false);
const shortRef = (ref: string) => ref.replace(/^refs\/(heads|remotes)\//, "");
/** The base Paseo recorded for a worktree it created, in the worktree's own Git directory. */
async function recordedBase(root: string): Promise<string | null> {
  try {
    const dir = (await git(root, ["rev-parse", "--absolute-git-dir"])).trim();
    const meta = JSON.parse(await readFile(join(dir, "paseo", "worktree.json"), "utf8")) as { baseRef?: unknown; baseRefName?: unknown };
    const ref = typeof meta.baseRef === "string" && meta.baseRef ? meta.baseRef : meta.baseRefName;
    return typeof ref === "string" && ref ? ref : null;
  } catch { return null; }
}
/** The branch origin's HEAD names, else main or master. */
async function defaultBranch(root: string): Promise<string | null> {
  const head = (await git(root, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]).catch(() => "")).trim();
  if (head.startsWith("refs/remotes/origin/")) return head.slice("refs/remotes/origin/".length);
  for (const name of ["main", "master"])
    if (await hasRef(root, "refs/remotes/origin/" + name) || await hasRef(root, "refs/heads/" + name)) return name;
  return null;
}
/** A branch name as the ref to compare with: what its local branch tracks under the same name, origin's copy, then the local branch. */
async function comparisonRef(root: string, base: string): Promise<string | null> {
  if (base.startsWith("refs/")) return await hasRef(root, base) ? base : null;
  const tracked = (await git(root, ["for-each-ref", "--format=%(upstream)%00%(upstream:remoteref)", "refs/heads/" + base]).catch(() => "")).trim().split("\0");
  if (tracked[0]?.startsWith("refs/remotes/") && tracked[1] === "refs/heads/" + base && await hasRef(root, tracked[0])) return tracked[0];
  for (const ref of ["refs/remotes/origin/" + base, "refs/remotes/" + base, "refs/heads/" + base]) if (await hasRef(root, ref)) return ref;
  return null;
}

/**
 * What a workspace's changes are measured against, the base Paseo counts its lines from: where the branch left its base
 * branch, the one Paseo recorded for a worktree it created or else the repository's default branch, compared through the
 * remote's copy when there is one. On the base branch itself, where it left origin's copy of that branch. Without
 * either, HEAD, so only uncommitted changes count. A repository with no commit yet compares with the empty tree.
 * `upstream` names the ref compared with. A node's own changes are counted apart from this, from its deliveries.
 */
export async function workspaceBase(root: string): Promise<{ base: string; upstream: string | null }> {
  let head: string;
  try { head = (await git(root, ["rev-parse", "--verify", "HEAD"])).trim(); } catch { return { base: await emptyTree(root), upstream: null }; }
  const branch = (await git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => "")).trim();
  const base = branch ? await recordedBase(root) ?? await defaultBranch(root) : null;
  if (base) {
    const onBase = base.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/[^/]+\//, "") === branch;
    const ref = !onBase ? await comparisonRef(root, base)
      : await hasRef(root, "refs/remotes/origin/" + branch) ? "refs/remotes/origin/" + branch : null;
    if (ref) {
      try { return { base: (await git(root, ["merge-base", head, ref])).trim(), upstream: shortRef(ref) }; }
      catch { /* Unrelated histories: uncommitted changes only. */ }
    }
  }
  return { base: head, upstream: null };
}

/** Every change since the workspace base, untracked files included, with the paths Git LFS manages. */
async function workspaceDiff(directory: string) {
  const root = await repository(directory);
  const { base, upstream } = await workspaceBase(root);
  const changes = await diffChanges(root, base);
  for (const path of await untracked(root)) changes.set(path, { path, oldPath: null, status: "added", added: null, deleted: null });
  const attributes = await lfsAttributes(root, [...changes.keys()]);
  const all = [...changes.values()].sort((a, b) => a.path.localeCompare(b.path));
  return { root, base, upstream, all, attributes };
}
const isLfsPath = (change: Change, paths: Set<string>) => paths.has(change.path) || (!!change.oldPath && paths.has(change.oldPath));

const summaryCache = new AsyncCache<ChangesSummary>(gitSnapshotCacheMs, 128);
/**
 * A workspace's changed lines and files, split by whether Git LFS manages each file. A binary that Git LFS doesn't
 * manage is an ordinary Git file with no line counts.
 */
export function changesSummary(directory: string) {
  return summaryCache.get(directory, async () => {
    const { root, base, all, attributes } = await workspaceDiff(directory);
    // Only files that may be LFS, binary or untracked need reading; tracked text already has its line counts.
    const read = all.filter(change => isLfsPath(change, attributes.paths) || change.added === null);
    const described = await describe(root, read, base, null, attributes.paths);
    const known = new Set(read.map(change => change.path));
    const plain = [...all.filter(change => !known.has(change.path)), ...described.filter(file => !file.lfs)];
    const lfs = described.filter(file => file.lfs);
    const sized = lfs.every(file => file.beforeBytes !== null && file.afterBytes !== null);
    return {
      git: { added: plain.reduce((sum, file) => sum + (file.added ?? 0), 0), deleted: plain.reduce((sum, file) => sum + (file.deleted ?? 0), 0),
        files: { added: plain.filter(file => file.status === "added").length, deleted: plain.filter(file => file.status === "deleted").length,
          edited: plain.filter(file => file.status !== "added" && file.status !== "deleted").length } },
      lfs: { files: lfs.length, bytes: sized ? lfs.reduce((sum, file) => sum + file.afterBytes! - file.beforeBytes!, 0) : null },
    };
  });
}

const listedFiles = 500;
/** The files behind `changesSummary`, Git and LFS apart, the first 500 by path. */
export async function workspaceChangeList(directory: string) {
  const { root, base, upstream, all, attributes } = await workspaceDiff(directory);
  const files = await describe(root, all.slice(0, listedFiles), base, null, attributes.paths);
  const name = (await git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim(), branch = name && name !== "HEAD" ? name : null;
  return { branch, upstream, git: files.filter(file => !file.lfs), lfs: files.filter(file => file.lfs), total: all.length, truncated: all.length > listedFiles };
}

/** One file of that list, diffed against the same base. */
export async function workspaceFileDetail(directory: string, path: string) {
  const root = await repository(directory);
  return fileDetail(root, path, null, (await workspaceBase(root)).base);
}
