import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentCommitTitles, categorySchema, categoryFilterSchema, requestSchema, snapshotSchema } from "../shared/changes";
import { applyNumstat, classify, diff, history, parseNames, selectCommits, snapshot, sidebar } from "./changes";
import { pointer, repositoryBranches, repositoryWorktrees, safePath, samePath } from "./git";

test("ownership uses Agent commit titles rather than workspace labels, preserving plus signs inside a title", () => {
  const title = "【玩家】fix: A + B + 【项目整理】docs: 规范";
  assert.deepEqual(agentCommitTitles(title), ["【玩家】fix: A + B", "【项目整理】docs: 规范"]);
  const all = [{ hash: "a", date: "", title: "【玩家】fix: A + B", parents: [] }, { hash: "b", date: "", title: "【地图】feat: C", parents: [] }];
  assert.deepEqual(selectCommits(all, { scope: "workspace", workspaceId: "player", workspaceName: "【玩家】", agentTitle: "", workspaceAgentTitles: ["【玩家】fix: A + B"] }).commits.map((c) => c.hash), ["a"]);
  assert.deepEqual(selectCommits(all, { scope: "agent", workspaceId: "player", workspaceName: "", agentTitle: title }).commits.map((c) => c.hash), ["a"]);
  assert.throws(() => safePath("D:/Repo", "../private"));
  assert.equal(classify("Terrain.asset", true), "binary");
  assert.equal(classify("Scene.unity", false), "binary");
  assert.equal(classify("Foo.cs", false), "code");
});

test("NUL parsers preserve tabs, unicode and rename paths", () => {
  const changes = parseNames("R100\0旧名 [a].cs\0新名\tx.cs\0M\0图.asset\0");
  applyNumstat(changes, "2\t1\t\0旧名 [a].cs\0新名\tx.cs\0-\t-\t图.asset\0");
  assert.equal(changes.get("新名\tx.cs")?.oldPath, "旧名 [a].cs");
  assert.equal(changes.get("新名\tx.cs")?.added, 2);
  assert.equal(changes.get("图.asset")?.added, null);
  assert.equal(pointer("version https://git-lfs.github.com/spec/v1\noid sha256:" + "a".repeat(64) + "\nsize 1234567\n")?.bytes, 1234567);
});

test("real Git snapshots separate assets, code, LFS and versions without changing the repository", async () => {
  const root = await mkdtemp(join(tmpdir(), "paseo-changes-test-"));
  function run(args: string[]) {
    return execFileSync("git", ["--no-optional-locks", "-c", `safe.directory=${root.replace(/\\/g, "/")}`, "-c", "filter.lfs.process=", "-c", "filter.lfs.clean=", "-c", "filter.lfs.required=false", "-C", root, ...args], { encoding: "utf8", windowsHide: true });
  }
  const request = (extra = {}) => requestSchema.parse({ cwd: root, scope: "repository", fresh: true, ...extra });
  try {
    run(["init", "-q"]); run(["config", "user.name", "Changes Test"]); run(["config", "user.email", "changes@example.invalid"]); run(["config", "core.autocrlf", "false"]);
    await mkdir(join(root, "Assets"));
    await writeFile(join(root, "Assets", "Player.cs"), "class Player {\n  int value = 1;\n}\n");
    await writeFile(join(root, "Assets", "Player.prefab"), "%YAML 1.1\nGameObject:\n  m_Name: Player\n");
    await writeFile(join(root, "Assets", "Terrain.asset"), Buffer.from([0, 1, 2, 3]));
    await writeFile(join(root, "Assets", "Player.prefab.meta"), "guid: aaa\n");
    await writeFile(join(root, ".gitattributes"), "*.fbx filter=lfs diff=lfs merge=lfs -text\n");
    const payload = Buffer.from([0, 3, 5, 7, 9, 11, 13, 15]), oid = createHash("sha256").update(payload).digest("hex");
    await writeFile(join(root, "Assets", "Model.fbx"), `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${payload.length}\n`);
    run(["add", "--all"]); run(["commit", "-qm", "【玩家】feat: 初始资产"]);
    const first = run(["rev-parse", "HEAD"]).trim();
    await writeFile(join(root, "Assets", "Player.cs"), "class Player {\n  int value = 2;\n}\n");
    run(["add", "--all"]); run(["commit", "-qm", "【玩家】fix: 调整数值"]);
    await rename(join(root, "Assets", "Player.prefab"), join(root, "Assets", "Hero.prefab"));
    run(["add", "--all"]); run(["commit", "-qm", "【玩家】refactor: 重命名资产"]);
    await writeFile(join(root, "Assets", "Map.prefab"), "%YAML 1.1\nGameObject:\n  m_Name: Map\n");
    run(["add", "--all"]); run(["commit", "-qm", "【地图】feat: 增加地图"]);
    await writeFile(join(root, "Assets", "Model.fbx"), payload); // Smudged LFS file is clean despite raw pointer difference.
    await writeFile(join(root, "Assets", "Player.cs"), "class Player {\n  int value = 3;\n}\n");
    run(["add", "--", "Assets/Player.cs"]);
    await writeFile(join(root, "Assets", "Player.cs"), "class Player {\n  int value = 4;\n  int other = 5;\n}\n");
    await writeFile(join(root, "Assets", "Hero.prefab"), "%YAML 1.1\nGameObject:\n  m_Name: Changed\n");
    await writeFile(join(root, "Assets", "Terrain.asset"), Buffer.from([0, 9, 2, 3])); // Same size, different bytes.
    await writeFile(join(root, "Assets", "新增 [1].cs"), "class Added {}\n");
    await writeFile(join(root, "Assets", "New.prefab"), "%YAML 1.1\nGameObject:\n  m_Name: New\n");
    const beforeIndex = await readFile(join(root, ".git", "index"));
    const beforeHead = run(["rev-parse", "HEAD"]);
    const result = snapshotSchema.parse(await snapshot(request()));
    assert(!result.files.some((f) => f.path === "Assets/Model.fbx"), "clean materialized LFS must not count as changed");
    assert.equal(result.lfsSummary?.changed, 0, "configured LFS is shown even when its files are clean");
    assert.equal(result.files.find((f) => f.path === "Assets/Terrain.asset")?.category, "binary");
    const binary = result.files.find((f) => f.path === "Assets/Terrain.asset")!;
    assert.equal(binary.beforeBytes, 4); assert.equal(binary.afterBytes, 4); assert.equal(binary.status, "modified");
    const script = result.files.find((f) => f.path === "Assets/Player.cs")!;
    assert.equal(script.added, 2); assert.equal(script.deleted, 1); assert.equal(script.staged, true);
    assert.equal(script.revisions, 2);
    assert.equal(result.files.find((f) => f.path === "Assets/Hero.prefab")?.added, null, "Unity YAML lines never count as code");
    assert.equal(result.files.find((f) => f.path === "Assets/New.prefab")?.category, "binary");
    assert.equal(result.files.find((f) => f.path === "Assets/新增 [1].cs")?.added, 1);
    assert((await diff({ cwd: root, path: "Assets/新增 [1].cs", commit: null })).text.includes("+class Added {}"));
    const revision = await history({ cwd: root, path: "Assets/Hero.prefab", ref: "HEAD" });
    assert.equal(revision.total, 2); assert.equal(revision.revisions[1].hash, first);
    const retainedTitles = ["【玩家】feat: 初始资产", "【玩家】fix: 调整数值", "【玩家】refactor: 重命名资产"];
    const workspace = await snapshot(request({ scope: "workspace", workspaceId: "player", workspaceName: "【玩家】", mode: "commit" }), retainedTitles);
    assert.equal(workspace.commits.length, 3); assert(workspace.commits.every((c) => c.title.startsWith("【玩家】")));
    assert(workspace.files.some((f) => f.oldPath === "Assets/Player.prefab"));
    const agent = await snapshot(request({ scope: "agent", agentTitle: "【玩家】fix: 调整数值 + 【玩家】feat: 初始资产", mode: "commit" }));
    assert.equal(agent.commits.length, 2); assert.equal(agent.selectedCommit?.title, "【玩家】fix: 调整数值");
    const clean = await snapshot(request({ includeUnchanged: true, search: "Model.fbx" }));
    assert.equal(clean.files[0].status, "unchanged"); assert.equal(clean.files[0].beforeBytes, payload.length);
    await writeFile(join(root, "Assets", "Model.fbx"), Buffer.from([0, 3, 5, 7, 9, 11, 13, 99]));
    const lfs = await snapshot(request({ search: "Model.fbx" }));
    assert.equal(lfs.files[0].beforeBytes, payload.length); assert.equal(lfs.files[0].afterBytes, payload.length); assert(lfs.files[0].workingChanged);
    assert.equal(lfs.lfsSummary?.editedFiles, 1);
    await writeFile(join(root, "Assets", "NewLfs.fbx"), Buffer.from([0, 5, 6, 7]));
    const lfsOnly = await snapshot(request({ lfsOnly: true }));
    assert.equal(lfsOnly.files.length, 2); assert(lfsOnly.files.every((f) => f.lfs));
    assert.equal(lfsOnly.lfsSummary?.addedFiles, 1); assert.equal(lfsOnly.lfsSummary?.editedFiles, 1);
    assert.equal(lfsOnly.files.find((f) => f.path === "Assets/NewLfs.fbx")?.afterBytes, 4);
    await rm(join(root, "Assets", "Model.fbx"));
    const lfsDeleted = await snapshot(request({ lfsOnly: true }));
    assert.equal(lfsDeleted.lfsSummary?.deletedFiles, 1); assert.equal(lfsDeleted.lfsSummary?.addedFiles, 1);
    assert.equal(lfsDeleted.lfsSummary?.changed, lfsDeleted.lfsSummary!.addedFiles + lfsDeleted.lfsSummary!.deletedFiles + lfsDeleted.lfsSummary!.editedFiles);
    const page = await snapshot(request({ limit: 1 }));
    assert(page.hasMore); assert.equal(page.files.length, 1); assert.deepEqual(page.summaries, (await snapshot(request())).summaries);
    const scoped = await snapshot(request({ scope: "workspace", workspaceId: "player", workspaceName: "【玩家】" }), retainedTitles);
    assert(scoped.files.some((f) => f.path === "Assets/Player.cs")); assert(!scoped.files.some((f) => f.path === "Assets/New.prefab"));
    assert.deepEqual(await readFile(join(root, ".git", "index")), beforeIndex);
    assert.equal(run(["rev-parse", "HEAD"]), beforeHead);
    await rename(join(root, "Assets", "Hero.prefab"), join(root, "Assets", "HeroRenamed.prefab"));
    run(["add", "--", "Assets/Hero.prefab", "Assets/HeroRenamed.prefab"]);
    const renamed = await snapshot(request({ search: "HeroRenamed" }));
    const renameEntry = renamed.files[0];
    assert.equal(renameEntry.oldPath, "Assets/Hero.prefab");
    assert.equal(renameEntry.historyPath, "Assets/Hero.prefab");
    assert.equal(renameEntry.revisions, 2);
    await assert.rejects(history({ cwd: root, path: "../private", ref: "HEAD" }));
    await assert.rejects(snapshot(request({ commit: "a".repeat(40), mode: "commit" })));
    console.log(JSON.stringify({ changedFiles: result.totalFiles, sameSizeBinaryDetected: true, cleanLfsExcluded: true, renameVersions: revision.total, repositoryUnchanged: true }));
  } finally {
    if (!root.startsWith(join(tmpdir(), "paseo-changes-test-"))) throw new Error("Refusing to remove an unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("only unpublished commits count; a push clears counts without changing HEAD or mislabeling old Agent titles", async () => {
  const root = await mkdtemp(join(tmpdir(), "paseo-changes-push-test-"));
  const run = (args: string[]) => execFileSync("git", ["--no-optional-locks", "-c", `safe.directory=${root.replace(/\\/g, "/")}`, "-C", root, ...args], { encoding: "utf8", windowsHide: true });
  const request = (extra = {}) => requestSchema.parse({ cwd: root, workspaceId: "player", scope: "workspace", workspaceName: "【玩家】", mode: "commit", fresh: true, ...extra });
  const retainedTitles = ["【玩家】feat: 已发布", "【玩家】fix: 未发布", "【玩家】fix: 再次本地修改"];
  const ownedSnapshot = (input: ReturnType<typeof request>) => snapshot(input, retainedTitles);
  try {
    run(["init", "-q", "-b", "main"]); run(["config", "user.name", "Push Test"]); run(["config", "user.email", "push@example.invalid"]);
    await writeFile(join(root, "Player.cs"), "initial\n");
    await writeFile(join(root, "Removed.png"), Buffer.from([0, 1, 2]));
    await writeFile(join(root, "Edited.png"), Buffer.from([0, 1, 2]));
    run(["add", "--all"]); run(["commit", "-qm", "【玩家】feat: 已发布"]);
    const initial = await ownedSnapshot(request());
    assert.equal(initial.unpushedCount, 1); assert.equal(initial.lfsSummary, null);
    const remote = join(root, ".git", "test-remote.git"); run(["init", "--bare", "-q", remote]);
    run(["remote", "add", "origin", remote]); run(["push", "-u", "origin", "main"]);
    await writeFile(join(root, "Player.cs"), "pending\n");
    await rm(join(root, "Removed.png"));
    await writeFile(join(root, "Edited.png"), Buffer.from([0, 9, 2]));
    await writeFile(join(root, "Added.png"), Buffer.from([0, 3, 4]));
    run(["add", "--all"]); run(["commit", "-qm", "【玩家】fix: 未发布"]);
    const selectedHash = run(["rev-parse", "HEAD"]).trim();
    await writeFile(join(root, "Map.cs"), "map\n"); run(["add", "--all"]); run(["commit", "-qm", "【地图】feat: 未发布地图"]);
    const beforePush = await ownedSnapshot(request());
    assert.equal(beforePush.pushBase, "origin/main");
    assert.equal(beforePush.unpushedCount, 1); assert.equal(beforePush.workspaceUnpushedCount, 1); assert.equal(beforePush.repositoryUnpushedCount, 2);
    assert.equal(beforePush.commits[0].hash, selectedHash);
    const overview = await sidebar({ items: [{ id: "player", name: "【玩家】", cwd: root }, { id: "map", name: "【地图】", cwd: root }] }, { player: retainedTitles, map: ["【地图】feat: 未发布地图"] });
    assert.equal(overview.items.find((i) => i.id === "player")?.codeAdded, 1);
    assert.equal(overview.items.find((i) => i.id === "player")?.codeDeleted, 1);
    assert.equal(overview.items.find((i) => i.id === "map")?.codeAdded, 1);
    const binaries = overview.items.find((i) => i.id === "player")!;
    assert.equal(binaries.binaryAdded, 1); assert.equal(binaries.binaryDeleted, 1); assert.equal(binaries.binaryEdited, 1);
    assert.equal(binaries.binaryFiles, binaries.binaryAdded + binaries.binaryDeleted + binaries.binaryEdited);
    await writeFile(join(root, "Player.cs"), "pending\nuncommitted\n");
    const net = await ownedSnapshot(request({ mode: "pending" }));
    const netSidebar = (await sidebar({ items: [{ id: "player", name: "【玩家】", cwd: root }] }, { player: retainedTitles })).items[0];
    const netCode = net.summaries.find((s) => s.category === "code")!, netBinary = net.summaries.find((s) => s.category === "binary")!;
    assert.equal(netCode.added, 2); assert.equal(netCode.deleted, 1);
    assert.equal(netSidebar.codeAdded, netCode.added); assert.equal(netSidebar.codeDeleted, netCode.deleted);
    assert.equal(netSidebar.binaryFiles, netBinary.changed);
    assert.equal(netSidebar.binaryAdded, netBinary.addedFiles); assert.equal(netSidebar.binaryDeleted, netBinary.deletedFiles); assert.equal(netSidebar.binaryEdited, netBinary.editedFiles);
    assert.equal(netSidebar.unpushed, net.unpushedCount);
    assert.equal(net.files.some((f) => f.path === "Map.cs"), false);
    const agentNet = await ownedSnapshot(request({ mode: "pending", scope: "agent", agentTitle: "【玩家】fix: 未发布" }));
    const summary = await ownedSnapshot(request({ mode: "pending", scope: "agent", agentTitle: "【玩家】fix: 未发布", summaryOnly: true, fresh: false }));
    assert.deepEqual(summary.files, []);
    assert.deepEqual(summary.summaries, agentNet.summaries);
    assert.equal(summary.totalFiles, agentNet.totalFiles);
    assert.equal(agentNet.unpushedCount, 1); assert.equal(agentNet.summaries.find((s) => s.category === "code")?.added, 2);
    assert.equal(agentNet.summaries.find((s) => s.category === "binary")?.changed, 3);
    assert.equal(agentNet.files.some((f) => f.path === "Map.cs"), false, "Agent pill must exclude a different Agent's commit files");
    const patch = await diff({ cwd: root, path: "Player.cs", commit: null, base: net.baseRef });
    assert(patch.text.includes("+pending") && patch.text.includes("+uncommitted"), "overview diff must include committed and uncommitted lines");
    await assert.rejects(diff({ cwd: root, path: "Player.cs", commit: null, base: "--output=bad" }));
    await writeFile(join(root, "Player.cs"), "pending\n");
    const cached = await ownedSnapshot(request({ fresh: false }));
    const filtered = await ownedSnapshot(request({ fresh: false, category: "code", search: "Player", limit: 1 }));
    assert.equal(cached.sampledAt, filtered.sampledAt, "filtering must reuse the scan");
    const agentInput = request({ scope: "agent", agentTitle: "【玩家】fix: 未发布 + 【玩家】feat: 已发布" });
    const agent = await ownedSnapshot(agentInput);
    assert.equal(agent.unpushedCount, 1); assert.deepEqual(agent.missingTitles, []);
    const sameHead = run(["rev-parse", "HEAD"]);
    run(["push", "origin", "main"]);
    assert.equal(run(["rev-parse", "HEAD"]), sameHead);
    const afterPush = await ownedSnapshot({ ...agentInput, commit: selectedHash });
    assert.equal(afterPush.unpushedCount, 0); assert.equal(afterPush.workspaceUnpushedCount, 0); assert.equal(afterPush.repositoryUnpushedCount, 0);
    assert.equal(afterPush.selectedCommit, null); assert.deepEqual(afterPush.commits, []); assert.deepEqual(afterPush.missingTitles, []);
    run(["branch", "--unset-upstream"]);
    assert.equal((await ownedSnapshot(request())).unpushedCount, 0);
    await writeFile(join(root, "Player.cs"), "pending again\n"); run(["add", "--all"]); run(["commit", "-qm", "【玩家】fix: 再次本地修改"]);
    const untrackedBranch = await ownedSnapshot(request());
    assert.equal(untrackedBranch.pushBase, "全部远端分支"); assert.equal(untrackedBranch.unpushedCount, 1);
    await writeFile(join(root, ".gitattributes"), "*.fbx filter=lfs diff=lfs -text\n");
    const configuredLfs = await ownedSnapshot(request());
    assert.equal(configuredLfs.lfsSummary?.changed, 0, "LFS configuration without matching files still enables the LFS card");
    await rm(join(root, ".gitattributes"));
    assert.equal((await ownedSnapshot(request())).lfsSummary, null);
    await mkdir(join(root,"nested"));
    await writeFile(join(root,"nested",".gitattributes"),"*.fbx filter=lfs\n");
    assert.equal((await ownedSnapshot(request())).lfsSummary?.changed,0);
    run(["add","nested/.gitattributes"]);run(["commit","-qm","nested LFS configuration"]);
    assert.equal((await ownedSnapshot(request())).lfsSummary?.changed,0);
  } finally {
    if (!root.startsWith(join(tmpdir(), "paseo-changes-push-test-"))) throw new Error("Unexpected test directory");
    await rm(root, { recursive: true, force: true });
  }
});

test("two review types fold old filters and classify text-backed assets as binary versions", () => {
  assert.deepEqual(categorySchema.options, ["code", "binary"]);
  assert.equal(categoryFilterSchema.parse("serialized"), "binary");
  for (const legacy of ["meta", "config", "docs", "other"]) assert.equal(categoryFilterSchema.parse(legacy), "code");
  for (const file of ["Scene.unity", "Hero.prefab", "Graph.asset", "Anim.controller", "Idle.anim", "Surface.mat", "Model.obj", "Icon.svg"]) assert.equal(classify(file, false), "binary", file);
  for (const file of ["Move.cs", "README.md", "Settings.json", "Player.prefab.meta", "Tool.asmdef", "unknown.extension"]) assert.equal(classify(file, false), "code", file);
  assert.equal(classify("unknown.extension", true), "binary");
});

test("asset A/D/E, sizes and revisions include Unity YAML; only ordinary text exposes line diffs", async () => {
  const root = await mkdtemp(join(tmpdir(), "paseo-two-review-types-"));
  const run = (args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true }).trim();
  try {
    run(["init", "-q"]); run(["config", "user.name", "Review Types Test"]); run(["config", "user.email", "review@example.invalid"]); run(["config", "core.autocrlf", "false"]);
    const textFiles = ["Move.cs", "README.md", "Settings.json", "Hero.prefab.meta"];
    const yamlAssets = ["Scene.unity", "Hero.prefab", "Surface.mat", "Anim.controller"];
    for (const file of textFiles) await writeFile(join(root, file), "old\n");
    for (const file of yamlAssets) await writeFile(join(root, file), "%YAML 1.1\nObject:\n  value: 1\n");
    await writeFile(join(root, "Model.obj"), "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
    await writeFile(join(root, "Removed.png"), Buffer.from([0,1,2]));
    run(["add", "--all"]); run(["commit", "-qm", "【玩家】feat: 初始版本"]);
    for (const file of textFiles) await writeFile(join(root, file), "old\nnew\n");
    for (const file of yamlAssets) await writeFile(join(root, file), "%YAML 1.1\nObject:\n  value: 2\n  another: 3\n");
    await rename(join(root, "Model.obj"), join(root, "Renamed.obj"));
    await rm(join(root, "Removed.png"));
    await writeFile(join(root, "Added.asset"), "%YAML 1.1\nObject:\n  value: 4\n");
    run(["add", "--all"]); run(["commit", "-qm", "【玩家】fix: 更新文本与资产"]);
    const commit = run(["rev-parse", "HEAD"]);
    const result = await snapshot(requestSchema.parse({ cwd: root, scope: "repository", mode: "commit", commit, fresh: true }));
    assert.deepEqual(result.summaries.map((summary) => summary.category), ["code", "binary"]);
    const code = result.summaries[0], binary = result.summaries[1];
    assert.equal(code.changed, 4); assert.equal(code.added, 4); assert.equal(code.deleted, 0);
    assert.equal(binary.changed, 7); assert.equal(binary.addedFiles, 1); assert.equal(binary.deletedFiles, 1); assert.equal(binary.editedFiles, 5);
    assert.equal(binary.added, 0); assert.equal(binary.deleted, 0);
    assert.equal(binary.measuredFiles, binary.changed);
    for (const asset of result.files.filter((file) => file.category === "binary")) { assert.equal(asset.added, null); assert.equal(asset.deleted, null); }
    assert.equal((await history({ cwd: root, path: "Scene.unity", ref: "HEAD" })).total, 2);
    assert((await diff({ cwd: root, path: "Scene.unity", commit })).text.includes("A/D/E"));
    assert(!(await diff({ cwd: root, path: "Scene.unity", commit })).text.includes("value: 2"));
    assert((await diff({ cwd: root, path: "README.md", commit })).text.includes("+new"));
    assert.equal(run(["status", "--porcelain"]), "");
  } finally {
    if (!root.startsWith(join(tmpdir(), "paseo-two-review-types-"))) throw new Error("Unexpected test directory");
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
