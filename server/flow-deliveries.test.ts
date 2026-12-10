import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deliveryItemSchema, inCommitScope, nodeCommitScope, scopePath } from "../shared/flow";
import { checkCommitScope, collectDeliveries } from "./flow-deliveries";

test("commit scope paths normalize to repository-relative entries and allow sibling .meta files", () => {
  assert.equal(scopePath(" ./Assets\\Arts//Foo/ "), "Assets/Arts/Foo");
  for (const bad of ["", "/Assets", "D:/Repo/Assets", "Assets/../Packages", "Assets/*.cs", "."]) assert.throws(() => scopePath(bad), bad);
  const scope = ["Assets/Arts/Foo", "Assets/Scenes/Main.unity"];
  assert.ok(inCommitScope("Assets/Arts/Foo/Mesh/a.fbx", scope));
  assert.ok(inCommitScope("Assets/Arts/Foo.meta", scope));
  assert.ok(inCommitScope("Assets/Scenes/Main.unity.meta", scope));
  assert.ok(!inCommitScope("Assets/Arts/FooBar/a.fbx", scope));
  assert.ok(!inCommitScope("Assets/Arts/Foo2.meta", scope));
  const item = (paths?: string[]) => deliveryItemSchema.parse({ name: "提交", check: paths ? { type: "commit", paths } : { type: "commit" } });
  assert.deepEqual(nodeCommitScope([item(["DCC/Foo"]), item(["Assets/Arts/Foo/", "DCC/Foo"])]), ["DCC/Foo", "Assets/Arts/Foo"]);
  assert.equal(nodeCommitScope([item(["DCC/Foo"]), item()]), null);
  assert.equal(nodeCommitScope([]), null);
});

test("delivered commits are rejected when they leave the scope, merge, or sit off the current branch", async () => {
  const root = await mkdtemp(join(tmpdir(), "paseo-flow-scope-test-"));
  const run = (args: string[]) => execFileSync("git", ["-c", `safe.directory=${root.replace(/\\/g, "/")}`, "-C", root, ...args], { encoding: "utf8" }).trim();
  async function commit(message: string, files: Record<string, string>) {
    for (const [path, text] of Object.entries(files)) { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), text); }
    run(["add", "-A"]); run(["commit", "-q", "-m", message]);
    return run(["rev-parse", "HEAD"]);
  }
  try {
    run(["init", "-q", "-b", "main"]); run(["config", "user.name", "Scope Test"]); run(["config", "user.email", "scope@example.invalid"]); run(["config", "core.autocrlf", "false"]);
    await commit("init", { "README.md": "root\n", "Assets/Other/b.txt": "b\n" });
    const scope = ["Assets/Arts/Foo", "DCC/Foo"];
    const inside = await commit("art", { "Assets/Arts/Foo/a.txt": "a\n", "Assets/Arts/Foo.meta": "meta\n", "DCC/Foo/a.blend": "blend\n" });
    await checkCommitScope(root, inside, scope);
    const outside = await commit("other", { "Assets/Other/b.txt": "changed\n" });
    await assert.rejects(checkCommitScope(root, outside, scope), /允许路径以外的 1 个文件：Assets\/Other\/b\.txt/);
    run(["mv", "Assets/Other/b.txt", "Assets/Arts/Foo/b.txt"]); run(["commit", "-q", "-m", "move"]);
    const moved = run(["rev-parse", "HEAD"]);
    await assert.rejects(checkCommitScope(root, moved, scope), /Assets\/Other\/b\.txt/);

    run(["checkout", "-q", "-b", "side"]);
    const side = await commit("side", { "Assets/Arts/Foo/side.txt": "side\n" });
    run(["checkout", "-q", "main"]);
    await assert.rejects(checkCommitScope(root, side, scope), /不在当前分支上/);
    await commit("main", { "Assets/Arts/Foo/main.txt": "main\n" });
    run(["merge", "-q", "--no-ff", "-m", "merge", "side"]);
    await assert.rejects(checkCommitScope(root, run(["rev-parse", "HEAD"]), scope), /合并提交/);

    const scoped = deliveryItemSchema.parse({ name: "美术提交", check: { type: "commit", paths: ["Assets/Arts/Foo/", "DCC/Foo"] } });
    const delivered = await collectDeliveries(root, [scoped], [{ itemId: scoped.id, value: inside + " " + inside.slice(0, 8) + ", " + side }], 3);
    assert.equal(delivered.receipts[0].value, inside + ", " + side);
    assert.deepEqual(delivered.commits.map(c => c.hash), [inside, side]);
    await assert.rejects(collectDeliveries(root, [scoped], [{ itemId: scoped.id, value: inside + " " + outside }], 3), /「美术提交」校验未通过：提交 [0-9a-f]{8} 改动了允许路径以外/);
    const open = deliveryItemSchema.parse({ name: "任意提交", check: { type: "commit" } });
    assert.equal((await collectDeliveries(root, [open], [{ itemId: open.id, value: outside }], 1)).receipts[0].value, outside);
  } finally { await rm(root, { recursive: true, force: true }); }
});
