import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatByteChange, formatBytes } from "../shared/changes";
import { applyNumstat, changesSummary, commitFiles, deliveryRounds, fileDetail, parseNames, readNodeChanges, uncommittedChanges, workspaceChangeList, workspaceFileDetail } from "./changes";
import { pointer, repositoryBranches, repositoryWorktrees, safePath, samePath } from "./git";

test("NUL parsers preserve tabs, unicode and rename paths", () => {
  const changes = parseNames("R100\0旧名 [a].cs\0新名\tx.cs\0M\0图.asset\0");
  applyNumstat(changes, "2\t1\t\0旧名 [a].cs\0新名\tx.cs\0-\t-\t图.asset\0");
  assert.equal(changes.get("新名\tx.cs")?.oldPath, "旧名 [a].cs");
  assert.equal(changes.get("新名\tx.cs")?.added, 2);
  assert.equal(changes.get("图.asset")?.added, null);
  assert.equal(pointer("version https://git-lfs.github.com/spec/v1\noid sha256:" + "a".repeat(64) + "\nsize 1234567\n")?.bytes, 1234567);
  assert.throws(() => safePath("D:/Repo", "../private"));
  assert.equal(formatBytes(1536), "1.5 KiB");
  assert.equal(formatByteChange(104858), "+102.4 KiB");
  assert.equal(formatByteChange(-2048), "−2.0 KiB");
});

test("交付按轮折叠，最新一轮在前，待验收的那轮单独标出", () => {
  const rounds = deliveryRounds([{ hash: "a", visit: 1 }, { hash: "b", visit: 2 }, { hash: "a", visit: 1 }], { visit: 3, commits: [{ hash: "c" }] });
  assert.deepEqual(rounds, [{ visit: 3, pending: true, hashes: ["c"] }, { visit: 2, pending: false, hashes: ["b"] }, { visit: 1, pending: false, hashes: ["a"] }]);
});

const pointerText = (fill: string, bytes: number) => "version https://git-lfs.github.com/spec/v1\noid sha256:" + fill.repeat(64) + "\nsize " + bytes + "\n";

test("节点更改读真实仓库：声明范围内未提交、交付的 Commit、文件详情与 LFS 体积", async () => {
  const root = await mkdtemp(join(tmpdir(), "flow-node-changes-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "filter.lfs.process=", "-c", "filter.lfs.clean=", "-c", "filter.lfs.required=false", ...args], { encoding: "utf8" });
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "flow@example.invalid"); git("config", "user.name", "Flow"); git("config", "core.autocrlf", "false");
    await mkdir(join(root, "Assets"));
    await writeFile(join(root, ".gitattributes"), "*.png filter=lfs diff=lfs merge=lfs -text\n");
    await writeFile(join(root, "Assets", "a.png"), pointerText("a", 1024));
    await writeFile(join(root, "Assets", "b.cs"), "class B {}\n");
    await writeFile(join(root, "README.md"), "readme\n");
    await writeFile(join(root, "old.txt"), "old\nline\n");
    git("add", "."); git("commit", "-q", "-m", "init");
    git("remote", "add", "origin", "https://example.invalid/game.git");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("branch", "--set-upstream-to=origin/main");
    await writeFile(join(root, "Assets", "a.png"), pointerText("b", 1024 + 104858));
    await writeFile(join(root, "Assets", "b.cs"), "class B { int x; }\n");
    git("add", "."); git("commit", "-q", "-m", "【玩家】feat: 移动");
    const hash = git("rev-parse", "HEAD").trim();
    await writeFile(join(root, "Assets", "b.cs"), "class B { int y; }\n");
    await writeFile(join(root, "Assets", "c.cs"), "class C {}\n");
    await writeFile(join(root, "README.md"), "changed\n");
    await rm(join(root, "old.txt"));

    const uncommitted = await uncommittedChanges(root, ["Assets"]);
    assert.deepEqual(uncommitted.map(file => [file.path, file.status, file.added, file.deleted]), [["Assets/b.cs", "modified", 1, 1], ["Assets/c.cs", "added", 1, 0]]);

    const delivered = await commitFiles(root, hash);
    assert.equal(delivered.truncated, false);
    const image = delivered.files.find(file => file.path === "Assets/a.png")!;
    assert.deepEqual([image.lfs, image.added, image.beforeBytes, image.afterBytes], [true, null, 1024, 1024 + 104858]);
    assert.deepEqual(delivered.files.find(file => file.path === "Assets/b.cs")!.added, 1);

    const text = await fileDetail(root, "Assets/b.cs", hash);
    assert.equal(text.lfs, false);
    assert.match(text.text!, /\+class B \{ int x; \}/);
    assert.deepEqual(text.history.map(entry => [entry.title, entry.revision]), [["【玩家】feat: 移动", 2], ["init", 1]]);
    const working = await fileDetail(root, "Assets/b.cs", null);
    assert.match(working.text!, /\+class B \{ int y; \}/);
    const lfs = await fileDetail(root, "Assets/a.png", hash);
    assert.deepEqual([lfs.lfs, lfs.text], [true, null]);

    // Unpushed commits, uncommitted and untracked changes since origin/main: lines and files outside LFS apart from the LFS files' net size.
    assert.deepEqual(await changesSummary(root), { git: { added: 3, deleted: 4, files: { added: 1, deleted: 1, edited: 2 } }, lfs: { files: 1, bytes: 104858 } });
    const listed = await workspaceChangeList(root);
    assert.deepEqual([listed.branch, listed.upstream, listed.total, listed.truncated], ["main", "origin/main", 5, false]);
    assert.deepEqual(listed.git.map(file => [file.path, file.status, file.added, file.deleted]),
      [["Assets/b.cs", "modified", 1, 1], ["Assets/c.cs", "added", 1, 0], ["old.txt", "deleted", 0, 2], ["README.md", "modified", 1, 1]]);
    assert.deepEqual(listed.lfs.map(file => [file.path, file.beforeBytes, file.afterBytes]), [["Assets/a.png", 1024, 1024 + 104858]]);
    // A file's diff runs from the same base, so it includes the unpushed commit.
    const since = await workspaceFileDetail(root, "Assets/b.cs");
    assert.match(since.text!, /-class B \{\}/);
    assert.match(since.text!, /\+class B \{ int y; \}/);

    const changes = await readNodeChanges(root, {
      claims: true, lfs: true, holdMinutes: 60, locks: ["Assets/a.png"], commits: [{ hash, visit: 1 }],
      declaration: { visit: 2, repo: "remote:example.invalid/game", paths: [{ path: "Assets", at: "2026-01-01T00:00:00.000Z" }, { path: "Assets/New.png", at: "2026-01-01T00:00:01.000Z" }] },
      claimsTable: [{ node: "n", visit: 2, path: "Assets", repo: "remote:example.invalid/game", status: "held", at: "2026-01-01T00:00:00.000Z", since: "2026-01-01T00:00:00.000Z" },
        { node: "n", visit: 2, path: "Assets/New.png", repo: "remote:example.invalid/game", status: "queued", at: "2026-01-01T00:00:01.000Z", since: "2026-01-01T00:00:01.000Z",
          holder: { run: "other", node: "m", name: "其他 / 地图" }, position: 1 }],
      nameOf: claim => ({ name: claim.holder!.name, elsewhere: claim.holder!.run !== "run" }),
    });
    assert.equal(changes.error, null);
    assert.equal(changes.branch, "main");
    assert.deepEqual(changes.declared.map(entry => [entry.path, entry.status, entry.directory, entry.lfs, entry.locked, entry.holder?.elsewhere ?? null]),
      [["Assets", "held", true, false, true, null], ["Assets/New.png", "queued", false, true, false, true]]);
    assert.deepEqual(changes.uncommitted.map(file => file.path), ["Assets/b.cs", "Assets/c.cs"]);
    assert.deepEqual(changes.rounds.map(round => [round.visit, round.commits.map(commit => [commit.title, commit.missing])]), [[1, [["【玩家】feat: 移动", false]]]]);

    const off = await readNodeChanges(root, { claims: false, lfs: false, holdMinutes: 60, locks: [], commits: [{ hash: "f".repeat(40), visit: 1 }],
      claimsTable: [], nameOf: () => ({ name: "", elsewhere: false }) });
    assert.deepEqual([off.declared.length, off.uncommitted.length, off.rounds[0].commits[0].missing], [0, 0, true]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("工作区更改和 Paseo 用同一基准：分支按默认分支整条统计，Paseo 记下的基准优先，分离 HEAD 只看未提交", async () => {
  const root = await mkdtemp(join(tmpdir(), "flow-workspace-base-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "flow@example.invalid"); git("config", "user.name", "Flow"); git("config", "core.autocrlf", "false");
    await writeFile(join(root, "a.txt"), "a\n");
    git("add", "."); git("commit", "-q", "-m", "init");
    git("remote", "add", "origin", "https://example.invalid/repo.git");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    // A branch already pushed to its own upstream still counts everything since it left main.
    git("checkout", "-q", "-b", "dev");
    await writeFile(join(root, "b.txt"), "one\ntwo\n");
    git("add", "."); git("commit", "-q", "-m", "b");
    git("update-ref", "refs/remotes/origin/dev", "HEAD");
    git("branch", "-q", "--set-upstream-to=origin/dev");
    await writeFile(join(root, "b.txt"), "one\ntwo\nthree\n");
    await writeFile(join(root, "c.txt"), "c\n");
    const listed = await workspaceChangeList(root);
    assert.equal(listed.upstream, "origin/main");
    assert.deepEqual(listed.git.map(file => [file.path, file.status, file.added]), [["b.txt", "added", 3], ["c.txt", "added", 1]]);
    assert.deepEqual((await changesSummary(root)).git, { added: 4, deleted: 0, files: { added: 2, deleted: 0, edited: 0 } });
    // The base Paseo recorded for its worktree wins over the default branch.
    git("branch", "-q", "release", "dev");
    await mkdir(join(root, ".git", "paseo"));
    await writeFile(join(root, ".git", "paseo", "worktree.json"), JSON.stringify({ version: 1, baseRefName: "release", baseRef: "release" }));
    const recorded = await workspaceChangeList(root);
    assert.equal(recorded.upstream, "release");
    assert.deepEqual(recorded.git.map(file => [file.path, file.status, file.added, file.deleted]), [["b.txt", "modified", 1, 0], ["c.txt", "added", 1, 0]]);
    const detail = await workspaceFileDetail(root, "b.txt");
    assert.doesNotMatch(detail.text!, /^\+one$/m);
    assert.match(detail.text!, /^\+three$/m);
    // Detached, with no branch to place it, only uncommitted changes count.
    git("checkout", "-q", "--detach");
    const detached = await workspaceChangeList(root);
    assert.equal(detached.upstream, null);
    assert.deepEqual(detached.git.map(file => file.path), ["b.txt", "c.txt"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a new worktree starts from the repository's local or remote-tracking branches", async () => {
  const root = await mkdtemp(join(tmpdir(), "flow-branches-")), plain = await mkdtemp(join(tmpdir(), "flow-plain-"));
  const run = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  try {
    run("init", "-b", "main");
    run("config", "user.email", "flow@example.invalid");
    run("config", "user.name", "Flow");
    await writeFile(join(root, "a.txt"), "a");
    run("add", ".");
    run("commit", "-m", "a");
    run("branch", "feature/x");
    run("branch", "origin/local");
    run("remote", "add", "origin", "https://example.invalid/repo.git");
    run("update-ref", "refs/remotes/origin/main", "HEAD");
    run("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    const branches = await repositoryBranches(root);
    assert.equal(branches.git, true);
    // A local branch named like a remote's keeps its full ref.
    assert.deepEqual(branches.local.map(b => [b.name, b.ref]).sort(),
      [["feature/x", "feature/x"], ["main", "main"], ["origin/local", "refs/heads/origin/local"]]);
    assert.deepEqual(branches.remote, [{ name: "origin/main", ref: "origin/main" }]);
    assert.deepEqual(await repositoryBranches(plain), { git: false, local: [], remote: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(plain, { recursive: true, force: true });
  }
});

test("选择工作树 lists the main checkout first, then linked worktrees with their branch and last commit date", async () => {
  const parent = await mkdtemp(join(tmpdir(), "flow-worktrees-")), root = join(parent, "main"), linked = join(parent, "feature-wt");
  await mkdir(root);
  const run = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  try {
    run("init", "-b", "main");
    run("config", "user.email", "flow@example.invalid");
    run("config", "user.name", "Flow");
    await writeFile(join(root, "a.txt"), "a");
    run("add", ".");
    run("commit", "-m", "a");
    run("worktree", "add", "-b", "feature", linked);
    const worktrees = await repositoryWorktrees(root);
    assert.deepEqual(worktrees.map(w => [w.name, w.main]), [["main", true], ["feature", false]]);
    assert.ok(samePath(worktrees[0].path, root) && samePath(worktrees[1].path, linked));
    assert.ok(worktrees.every(w => w.date && !Number.isNaN(Date.parse(w.date))));
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
