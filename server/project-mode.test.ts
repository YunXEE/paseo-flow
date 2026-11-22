import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { nativeMode } from "../shared/project-mode";
import { resolveProjectMode } from "./project-mode";

test("only the checkout root opts a workspace into CoCo and commit aggregation", async t => {
  const base = await mkdtemp(join(tmpdir(), "coco-mode-"));
  t.after(async () => {
    assert.equal(dirname(resolve(base)), resolve(tmpdir()));
    await rm(base, { recursive:true, force:true });
  });
  const root = join(base, "project"), child = join(root, "child"), file = join(root, "COCO.json");
  await mkdir(child, { recursive:true });
  async function lookup(id: string) { return id === "play" ? { name:"game", title:"【玩法开发】" } : { name:"QA" }; }
  const mode = (cwd = child, id = "play") => resolveProjectMode(cwd, id, lookup);
  const write = (config: object) => writeFile(file, "\uFEFF" + JSON.stringify(config));
  await writeFile(join(base, "COCO.json"), '{"aggregateCommits":true}');
  assert.deepEqual(await mode(base), nativeMode);
  const git = (...args: string[]) => execFileSync("git", ["-C",root,...args], {windowsHide:true,stdio:"pipe"});
  git("init","-q","-b","task");
  await writeFile(join(child, "COCO.json"), '{"aggregateCommits":true}');
  assert.deepEqual(await mode(), nativeMode);
  await write({workspaces:["【玩法开发】"],aggregateCommits:true});
  assert.deepEqual(await mode(), {workspaceEnabled:true,aggregateCommits:true,configError:null});
  assert.deepEqual(await mode(root,"qa"), nativeMode);
  await write({workspaces:["play"]});
  assert.deepEqual(await mode(), {workspaceEnabled:true,aggregateCommits:false,configError:null});
  await write({workspaces:[],aggregateCommits:true});
  assert.deepEqual(await mode(), nativeMode);
  await write({aggregateCommits:false});
  assert.equal((await mode(root,"qa")).aggregateCommits,false);
  await write({aggregateCommits:true});
  assert.equal((await mode(root,"qa")).aggregateCommits,true);
  git("add","COCO.json");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-qm","fixture");
  const checkout = join(base,"other-worktree");
  git("worktree","add","-q","--detach",checkout);
  await rm(join(checkout,"COCO.json"));
  assert.deepEqual(await mode(checkout),nativeMode);
  assert.equal((await mode(root)).aggregateCommits,true);
  for (const invalid of ['{"aggregateCommits":"yes"}','{"workspces":[],"aggregateCommits":true}',"{", "[]"]) {
    await writeFile(file,invalid);
    const result = await mode();
    assert.equal(result.aggregateCommits,false);
    assert.equal(result.workspaceEnabled,false);
    assert.match(result.configError!,/COCO\.json/);
  }
  await rm(file);
  await writeFile(join(root, "coco.json"), '{"aggregateCommits":true}');
  assert.deepEqual(await mode(),nativeMode);
});

test("a task worktree inherits the local main configuration and applies the workspace filter", async t => {
  const base = await mkdtemp(join(tmpdir(), "coco-main-mode-"));
  t.after(async () => {
    assert.equal(dirname(resolve(base)), resolve(tmpdir()));
    await rm(base, { recursive:true, force:true });
  });
  const root = join(base, "repo"), checkout = join(base, "task worktree");
  await mkdir(root);
  const git = (...args: string[]) => execFileSync("git", ["-C",root,...args], {windowsHide:true,stdio:"pipe"});
  git("init","-q","-b","main");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","base");
  git("worktree","add","-qb","task",checkout);
  await writeFile(join(root,"COCO.json"), '{"workspaces":["Task P001"],"aggregateCommits":true}');
  const lookup = async (id:string) => ({name:id,title:id === "p001" ? "Task P001" : "Task P002"});
  const mode = (id = "p001") => resolveProjectMode(checkout,id,lookup);
  assert.deepEqual(await mode(), {workspaceEnabled:true,aggregateCommits:true,configError:null});
  assert.deepEqual(await mode("p002"), nativeMode);
  assert.equal(git("-C",checkout,"status","--porcelain").toString(), "");
  await writeFile(join(checkout,"COCO.json"), '{"aggregateCommits":false}');
  assert.deepEqual(await mode(), {workspaceEnabled:true,aggregateCommits:false,configError:null});
  await writeFile(join(checkout,"COCO.json"), '{');
  assert.match((await mode()).configError!,/COCO\.json/);
});

test("the configuration can come from origin/master with no main or master worktree", async t => {
  const root = await mkdtemp(join(tmpdir(), "coco-origin-mode-"));
  t.after(async () => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    await rm(root, { recursive:true, force:true });
  });
  const git = (...args: string[]) => execFileSync("git", ["-C",root,...args], {windowsHide:true,stdio:"pipe"});
  git("init","-q","-b","task");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","base");
  git("switch","-qc","seed");
  await writeFile(join(root,"COCO.json"), '{"aggregateCommits":true}');
  git("add","COCO.json");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-qm","configuration");
  git("update-ref","refs/remotes/origin/master","HEAD");
  git("switch","-q","task");
  git("branch","-D","seed");
  assert.deepEqual(await resolveProjectMode(root,"task",async () => null), {workspaceEnabled:true,aggregateCommits:true,configError:null});
  assert.equal(git("status","--porcelain").toString(), "");
});
