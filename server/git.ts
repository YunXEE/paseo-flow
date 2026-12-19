import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, realpathSync } from "node:fs";
import { lstat, open, realpath, readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

let running = 0;
const waiting: Array<() => void> = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 5) await new Promise<void>((r) => waiting.push(r));
  running++;
  try { return await fn(); } finally { running--; waiting.shift()?.(); }
}
export function git(root: string, args: string[], input?: string): Promise<string> {
  return slot(() => new Promise((done, fail) => {
    const child = execFile("git", ["--no-optional-locks", "--literal-pathspecs", "-c", `safe.directory=${root.replace(/\\/g, "/")}`,
      "-c", "core.quotepath=false", "-c", "core.safecrlf=false",
      // Avoid LFS clean-filter writes during inspection. Pointer equivalence is checked below.
      "-c", "filter.lfs.process=", "-c", "filter.lfs.clean=", "-c", "filter.lfs.required=false",
      "-C", root, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60_000,
windowsHide: true, env: { ...process.env, LC_ALL:"C", GIT_OPTIONAL_LOCKS: "0", GIT_LFS_SKIP_SMUDGE: "1" } },
      (error, stdout, stderr) => error ? fail(new Error((stderr || error.message).trim())) : done(stdout));
    // Git may reject a request before consuming its complete stdin. Surface the command error without terminating the plugin host.
    child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE" && error.code !== "EOF" && error.code !== "ERR_STREAM_DESTROYED") fail(error);
    });
    child.stdin?.end(input);
  }));
}
export async function inGitWorkTree(cwd:string):Promise<boolean>{
  if(!isAbsolute(cwd)) return false;
  try { return (await git(cwd,["rev-parse","--is-inside-work-tree"])).trim()==="true"; }
  catch(error) {
    if(error instanceof Error && /not a git repository/i.test(error.message))return false;
    throw error;
  }
}
export async function repository(cwd: string): Promise<string> {
  if (!isAbsolute(cwd)) throw new Error("请选择仓库的绝对路径。");
  try { return (await git(cwd, ["rev-parse", "--show-toplevel"])).trim(); }
  catch { throw new Error(`不是 Git 仓库或目录不可访问：${cwd}`); }
}
/** Read this checkout's commit, but keep a stable anchor if Paseo later archives the linked worktree. */
export async function worktreeSnapshot(cwd:string) {
  if (!isAbsolute(cwd)) throw Error("请选择仓库的绝对路径。");
  const refs=await git(cwd,["rev-parse","--path-format=absolute","--git-common-dir","--show-toplevel","--verify","HEAD^{commit}"]);
  const [common,checkout,head]=refs.trimEnd().split(/\r?\n/);
  if (!checkout || !head || !isAbsolute(checkout) || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head))
    throw Error("无法读取工作树的 Git 提交");
  return {root:basename(common)===".git"?dirname(common):checkout,head};
}
/**
 * The branches a new worktree can start from, most recently committed first. Remote branches are the remote-tracking
 * refs from the last fetch. A local branch whose name starts with a remote's name keeps its full ref, so creating the
 * worktree doesn't take it for that remote's branch.
 */
export async function repositoryBranches(directory: string) {
  let root: string;
  try { root = await repository(directory); }
  catch { return { git: false, local: [], remote: [] }; }
  const lines = (text: string) => text.split(/\r?\n/).filter(Boolean);
  const [heads, tracking, remotes] = await Promise.all([
    git(root, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:strip=2)", "refs/heads"]),
    git(root, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:strip=2)", "refs/remotes"]),
    git(root, ["remote"]),
  ]);
  const names = lines(remotes);
  return {
    git: true,
    local: lines(heads).map(name => ({ name, ref: names.some(remote => name.startsWith(remote + "/")) ? "refs/heads/" + name : name })),
    remote: lines(tracking).filter(name => !name.endsWith("/HEAD") && names.some(remote => name.startsWith(remote + "/"))).map(name => ({ name, ref: name })),
  };
}
/**
 * Paths are compared as the host's file system does: without regard to case on Windows. Two existing paths spelled
 * differently, such as a symbolic link and its target or a Windows short name and its long name, are compared by their
 * real paths. A path that is missing or can't be resolved matches only its own spelling.
 */
export function samePath(a: string, b: string) {
  const same = (x: string, y: string) => x === y || (process.platform === "win32" && x.toLowerCase() === y.toLowerCase());
  const left = resolve(a), right = resolve(b);
  if (same(left, right)) return true;
  try { return same(realpathSync.native(left), realpathSync.native(right)); }
  catch { return false; }
}
/**
 * The checkouts of a repository from `git worktree list`: the main one first, then linked worktrees, most recently
 * committed first. Bare and prunable entries are left out.
 */
export async function repositoryWorktrees(root: string) {
  const blocks = (await git(root, ["worktree", "list", "--porcelain"])).split(/\r?\n\r?\n/);
  const entries = blocks.map((block, index) => {
    const fields = new Map(block.split(/\r?\n/).filter(Boolean).map(line => {
      const at = line.indexOf(" ");
      return at < 0 ? [line, ""] as const : [line.slice(0, at), line.slice(at + 1)] as const;
    }));
    const path = fields.get("worktree"), branch = fields.get("branch")?.replace(/^refs\/heads\//, "");
    if (!path || fields.has("bare") || fields.has("prunable")) return null;
    return { path: resolve(path), name: branch || basename(path), main: index === 0, head: fields.get("HEAD") ?? "" };
  }).filter(entry => !!entry);
  const commits = [...new Set(entries.map(entry => entry.head).filter(head => /^[0-9a-f]{40,64}$/.test(head) && !/^0+$/.test(head)))];
  const dates = new Map<string, string>();
  if (commits.length) try {
    for (const line of (await git(root, ["log", "--no-walk=unsorted", "--format=%H %cI", ...commits])).split(/\r?\n/)) {
      const [hash, date] = line.split(" ");
      if (hash && date) dates.set(hash, date);
    }
  } catch { /* A worktree without a readable commit is listed without a date. */ }
  return entries.map(({ head, ...entry }) => ({ ...entry, ...(dates.has(head) && { date: dates.get(head)! }) }))
    .sort((a, b) => Number(b.main) - Number(a.main) || (b.date ?? "").localeCompare(a.date ?? ""));
}
export function safePath(root: string, path: string): string {
  if (!path || path.includes("\0") || isAbsolute(path)) throw new Error("文件路径必须位于仓库内。");
  const target = resolve(root, path), rel = relative(root, target);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("文件路径超出仓库。");
  return target;
}
export async function checkedPath(root: string, path: string): Promise<string> {
  const target = safePath(root, path);
  try {
    const actual = await realpath(target), rel = relative(await realpath(root), actual);
    if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("不读取指向仓库外的链接。");
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  return target;
}
export async function lfsAttributes(root: string, candidates: string[]): Promise<{ paths: Set<string>; enabled: boolean }> {
  // Git can filter the index in-process. Only these constant pathspecs use magic.
  const tracked = await git(root, ["--no-literal-pathspecs", "ls-files", "-z", "--", ":(attr:filter=lfs)"]);
  const lfs = new Set(tracked.split("\0").filter(Boolean));
  const remaining = candidates.filter(path => !lfs.has(path));
  if (remaining.length) {
    const attributes = (await git(root, ["check-attr", "-z", "--stdin", "filter"], remaining.join("\0") + "\0")).split("\0");
    for (let i = 0; i + 2 < attributes.length; i += 3) if (attributes[i + 2] === "lfs") lfs.add(attributes[i]);
  }
  if (lfs.size) return { paths:lfs, enabled:true };
  const nested = await git(root, ["--no-literal-pathspecs", "ls-files", "-z", "--", ":(glob)**/.gitattributes"]);
  const configs = new Set([".gitattributes", ...nested.split("\0").filter(Boolean), ...candidates.filter(p => p.endsWith("/.gitattributes"))]);
  for (const path of configs) {
    try {
      const contents = await readFile(await checkedPath(root, path), "utf8");
      if (contents.split(/\r?\n/).some((line) => !/^\s*#/.test(line) && /(?:^|\s)filter=lfs(?:\s|$)/.test(line))) return { paths:lfs, enabled:true };
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return { paths:lfs, enabled:false };
}
export type BlobInfo = { bytes: number; lfs: boolean; oid: string | null };
export function pointer(text: string): BlobInfo | null {
  if (!/^version https:\/\/git-lfs.github.com\/spec\/v1\r?\n/.test(text)) return null;
  const oid = text.match(/^oid sha256:([a-f0-9]{64})\r?$/m)?.[1];
  const bytes = text.match(/^size ([0-9]+)\r?$/m)?.[1];
  return oid && bytes ? { bytes: Number(bytes), lfs: true, oid } : null;
}
const blobs = new Map<string, Promise<BlobInfo | null>>();
export async function blobInfo(root: string, ref: string, path: string): Promise<BlobInfo | null> {
  const key = `${root}\0${ref}\0${path}`;
  let cached = blobs.get(key);
  if (!cached) {
    cached = (async () => {
      try {
        const bytes = Number((await git(root, ["cat-file", "-s", `${ref}:${path}`])).trim());
        if (bytes < 1024) { const ptr = pointer(await git(root, ["cat-file", "blob", `${ref}:${path}`])); if (ptr) return ptr; }
        return { bytes, lfs: false, oid: null };
      } catch { return null; }
    })();
    if (blobs.size > 15_000) blobs.clear();
    blobs.set(key, cached);
  }
  return cached;
}
const hashes = new Map<string, { stamp: string; hash: string }>();
export async function diskInfo(root: string, path: string, hash = false): Promise<(BlobInfo & { binary: boolean }) | null> {
  const target = await checkedPath(root, path);
  try {
    const stat = await lstat(target);
    if (!stat.isFile()) return null;
    const fd = await open(target, "r");
    const sample = Buffer.alloc(Math.min(stat.size, 4096));
    try { await fd.read(sample, 0, sample.length, 0); } finally { await fd.close(); }
    const ptr = stat.size < 1024 ? pointer(sample.toString("utf8")) : null;
    if (ptr) return { ...ptr, binary: true };
    let oid: string | null = null;
    if (hash) {
      const stamp = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`, previous = hashes.get(target);
      if (previous?.stamp === stamp) oid = previous.hash;
      else {
        const digest = createHash("sha256");
        for await (const chunk of createReadStream(target)) digest.update(chunk);
        oid = digest.digest("hex");
        if (hashes.size > 5000) hashes.clear();
        hashes.set(target, { stamp, hash: oid });
      }
    }
    return { bytes: stat.size, lfs: false, oid, binary: sample.includes(0) };
  } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
}
