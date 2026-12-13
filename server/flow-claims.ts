import { realpath } from "node:fs/promises";
import { inCommitScope, pathsOverlap, type Claim, type Declaration, type Run } from "../shared/flow";
import { git } from "./git";

/** A node's declaration counts while the node works on the declared visit and hasn't delivered it. */
export function activeDeclaration(run: Run, node: string): Declaration | undefined {
  const state = run.states[node];
  const declaration = state?.declaration;
  if (!declaration || declaration.visit !== state.visit || state.archived || state.phase === "done" || state.phase === "pending") return;
  return declaration;
}

type Entry = { run: Run; node: string; name: string; visit: number; path: string; repo: string; at: string; host?: string; previous?: Claim };

/**
 * 声明占用, first come first served, over the runs this host arbitrates. A path goes to the earliest declaration that
 * overlaps it; later ones queue in declaration order. Once a node waits for a path, its holder keeps it at most
 * `holdMs` of its run; then the path is revoked and goes to the next in line.
 */
export function arbitrate(runs: readonly Run[], now: number, holdMs: (run: Run) => number): Map<string, Claim[]> {
  const entries: Entry[] = [];
  for (const run of runs) for (const node of run.graph.nodes) {
    const declaration = activeDeclaration(run, node.id);
    if (!declaration) continue;
    // A node name can span lines on the canvas; messages name it by its first line.
    const name = node.name.split(/\r?\n/).find(line => line.trim())?.trim() ?? node.name;
    for (const {path, at} of declaration.paths) entries.push({run, node:node.id, name, visit:declaration.visit, path,
      repo:declaration.repo, at, ...(run.replica && {host:run.replica.owners[node.id]}),
      previous:run.claims?.find(claim => claim.node === node.id && claim.visit === declaration.visit && claim.path === path)});
  }
  entries.sort((a, b) => a.at.localeCompare(b.at) || a.run.id.localeCompare(b.run.id) || a.node.localeCompare(b.node) || a.path.localeCompare(b.path));
  const stamp = new Date(now).toISOString();
  const revoked = new Set(entries.filter(entry => entry.previous?.status === "revoked"));
  const same = (a: Entry, b: Entry) => a.run === b.run && a.node === b.node;
  let result = new Map<Entry, Claim>();
  for (let round = 0; round <= entries.length; round++) {
    result = new Map();
    entries.forEach((entry, index) => {
      const base = {node:entry.node, visit:entry.visit, path:entry.path, repo:entry.repo, at:entry.at};
      if (revoked.has(entry)) { result.set(entry, {...base, status:"revoked", since:entry.previous?.since ?? stamp}); return; }
      const earlier = entries.slice(0, index);
      // A path inside one the node already holds is the node's too.
      const covered = earlier.some(other => same(other, entry) && result.get(other)?.status === "held" && inCommitScope(entry.path, [other.path]));
      const blockers = covered ? [] : earlier.filter(other => !revoked.has(other) && !same(other, entry) &&
        other.repo === entry.repo && pathsOverlap(other.path, entry.path));
      if (!blockers.length) {
        result.set(entry, {...base, status:"held", since:entry.previous?.status === "held" ? entry.previous.since : stamp});
        return;
      }
      const holder = blockers.find(other => result.get(other)?.status === "held") ?? blockers[0];
      result.set(entry, {...base, status:"queued", since:entry.previous?.status === "queued" ? entry.previous.since : stamp,
        holder:{run:holder.run.id, node:holder.node, name:holder.run === entry.run ? holder.name : holder.run.graph.name+" / "+holder.name,
          ...(holder.host && {host:holder.host})},
        position:1 + new Set(blockers.filter(other => result.get(other)?.status === "queued").map(other => other.run.id + "/" + other.node)).size});
    });
    const expired = entries.filter(holder => {
      const held = result.get(holder);
      if (held?.status !== "held") return false;
      const waiting = entries.filter(other => {
        const queued = result.get(other);
        return queued?.status === "queued" && queued.holder?.run === holder.run.id && queued.holder.node === holder.node &&
          other.repo === holder.repo && pathsOverlap(other.path, holder.path);
      });
      if (!waiting.length) return false;
      const contested = Math.min(...waiting.map(other => Math.max(Date.parse(result.get(other)!.since), Date.parse(held.since))));
      return now - contested >= holdMs(holder.run);
    });
    if (!expired.length) break;
    for (const entry of expired) revoked.add(entry);
  }
  const byRun = new Map<string, Claim[]>(runs.map(run => [run.id, []]));
  for (const entry of entries) byRun.get(entry.run.id)!.push(result.get(entry)!);
  return byRun;
}

/** The paths a node holds for its visit, as the host that started the run last arbitrated them. */
export function heldPaths(run: Run, node: string, visit: number) {
  return (run.claims ?? []).filter(claim => claim.node === node && claim.visit === visit && claim.status === "held").map(claim => claim.path);
}

/** What the agent should hear about its claims now, compared with what it heard last. */
export function claimNotice(run: Run, node: string) {
  const state = run.states[node];
  const declaration = activeDeclaration(run, node);
  const claims = declaration ? (run.claims ?? []).filter(claim => claim.node === node && claim.visit === declaration.visit) : [];
  const now = Object.fromEntries(claims.map(claim => [claim.path, claim.status]));
  const signature = JSON.stringify(now);
  if (!declaration || signature === (state.claimNotice ?? "{}") || !claims.length) return {signature, text:""};
  const before = JSON.parse(state.claimNotice ?? "{}") as Record<string, Claim["status"]>;
  const lines: string[] = [];
  for (const claim of claims) {
    const was = before[claim.path];
    if (was === claim.status) continue;
    if (claim.status === "held") lines.push(was === "queued" ? "「"+claim.path+"」轮到本节点了，现在可以修改。" : "「"+claim.path+"」已由本节点占用。");
    else if (claim.status === "queued") lines.push("「"+claim.path+"」在排队，排在「"+claim.holder!.name+"」之后，第 "+claim.position+" 位。轮到时 Flow 会再通知。");
    else lines.push("「"+claim.path+"」有节点排队超过了最长持有时间，已自动释放给下一个节点。本节点之后交付的 Commit 不能再改这条路径。");
  }
  return {signature, text:lines.length ? ["Flow 声明占用 · 变化", ...lines].join("\n") : ""};
}

/** Checks declared paths against the deliverables' 允许改动的路径, and returns them normalized. */
export function checkDeclaredPaths(paths: readonly string[], allowed: readonly string[] | null) {
  if (!allowed) return;
  const outside = paths.filter(path => !inCommitScope(path, allowed));
  if (outside.length) throw Error("声明须在交付物「允许改动的路径」之内："+outside.join("、")+"。允许路径："+allowed.join("、"));
}

/** Names a repository the same on every host: by its origin remote, or by its Git directory on this host. */
export async function repositoryKey(root: string, host: string) {
  try {
    const url = (await git(root, ["config", "--get", "remote.origin.url"])).trim();
    if (url) return "remote:" + url.replace(/^[a-z+]+:\/\/(?:[^@/]+@)?/i, "").replace(/^[^@/:]+@/, "").replace(/:(?!\d)/, "/")
      .replace(/\.git$/i, "").replace(/\/+$/, "").toLowerCase();
  } catch { /* No origin remote. */ }
  const common = (await git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
  return "local:" + host + ":" + (await realpath(common)).replaceAll("\\", "/").toLowerCase();
}

/** Files under `paths` with changes Git hasn't committed, untracked files included. */
export async function uncommittedPaths(root: string, paths: readonly string[]) {
  if (!paths.length) return [];
  const raw = (await git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...paths])).split("\0");
  const result: string[] = [];
  for (let i = 0; i < raw.length && raw[i];) {
    const row = raw[i++];
    result.push(row.slice(3));
    if (/[RC]/.test(row.slice(0, 2))) i++;
  }
  return result;
}

/** The tracked files under `paths` that Git LFS manages. */
export async function lfsFilesUnder(root: string, paths: readonly string[]) {
  if (!paths.length) return [];
  const tracked = (await git(root, ["ls-files", "-z", "--", ...paths])).split("\0").filter(Boolean);
  if (!tracked.length) return [];
  const attributes = (await git(root, ["check-attr", "-z", "--stdin", "filter"], tracked.join("\0") + "\0")).split("\0");
  const lfs: string[] = [];
  for (let i = 0; i + 2 < attributes.length; i += 3) if (attributes[i + 2] === "lfs") lfs.push(attributes[i]);
  return lfs;
}

/** Locks a file with Git LFS. A file that is already locked counts as locked. */
export async function lfsLock(root: string, path: string) {
  try { await git(root, ["lfs", "lock", "--", path]); }
  catch (error) { if (!/lock exists|already (been )?locked/i.test(error instanceof Error ? error.message : String(error))) throw error; }
}

/** Unlocks a file Flow locked. A file without a lock counts as unlocked. */
export async function lfsUnlock(root: string, path: string) {
  try { await git(root, ["lfs", "unlock", "--", path]); }
  catch (error) { if (!/not found|no matching lock|not locked|unable to get lock/i.test(error instanceof Error ? error.message : String(error))) throw error; }
}
