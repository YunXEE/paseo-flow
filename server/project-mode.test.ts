import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { nativeMode, type ProjectPreference } from "../shared/project-mode";
import { ProjectModes, readLegacyProjectMode } from "./project-mode";

test("only the checkout root opts a workspace into CoCo and commit aggregation", async t => {
  const base = await mkdtemp(join(tmpdir(), "coco-mode-"));
  t.after(async () => {
    assert.equal(dirname(resolve(base)), resolve(tmpdir()));
    await rm(base, { recursive:true, force:true });
  });
  const root = join(base, "project"), child = join(root, "child"), file = join(root, "COCO.json");
  await mkdir(child, { recursive:true });
  const mode = (cwd = child) => readLegacyProjectMode(cwd);
  const write = (config: object) => writeFile(file, "\uFEFF" + JSON.stringify(config));
  await writeFile(join(base, "COCO.json"), '{"aggregateCommits":true}');
  assert.deepEqual(await mode(base), nativeMode);
  const git = (...args: string[]) => execFileSync("git", ["-C",root,...args], {windowsHide:true,stdio:"pipe"});
  git("init","-q","-b","task");
  await writeFile(join(child, "COCO.json"), '{"aggregateCommits":true}');
  assert.deepEqual(await mode(), nativeMode);
  await write({workspaces:["【玩法开发】"],aggregateCommits:true});
  assert.deepEqual(await mode(), {workspaceEnabled:true,repositoryEnabled:true,aggregateCommits:true,configError:null});
  assert.deepEqual(await mode(root), {workspaceEnabled:true,repositoryEnabled:true,aggregateCommits:true,configError:null});
  await write({workspaces:["play"]});
  assert.deepEqual(await mode(), {workspaceEnabled:true,repositoryEnabled:true,aggregateCommits:false,configError:null});
  await write({workspaces:[],aggregateCommits:true});
  assert.deepEqual(await mode(), {workspaceEnabled:true,repositoryEnabled:true,aggregateCommits:true,configError:null});
  await write({aggregateCommits:false});
  assert.equal((await mode(root)).aggregateCommits,false);
  await write({aggregateCommits:true});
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

test("all worktrees inherit a local main configuration even if an old workspace list is present", async t => {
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
  const mode = () => readLegacyProjectMode(checkout);
  assert.deepEqual(await mode(), {workspaceEnabled:true,repositoryEnabled:true,aggregateCommits:true,configError:null});
  assert.equal(git("-C",checkout,"status","--porcelain").toString(), "");
  await writeFile(join(checkout,"COCO.json"), '{"aggregateCommits":false}');
  assert.deepEqual(await mode(), {workspaceEnabled:true,repositoryEnabled:true,aggregateCommits:false,configError:null});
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
  assert.deepEqual(await readLegacyProjectMode(root), {workspaceEnabled:true,repositoryEnabled:true,aggregateCommits:true,configError:null});
  assert.equal(git("status","--porcelain").toString(), "");
});

test("repository opt-in propagates from a worktree on a version branch", async t => {
  const base = await mkdtemp(join(tmpdir(), "coco-version-mode-"));
  t.after(async () => {
    assert.equal(dirname(resolve(base)), resolve(tmpdir()));
    await rm(base, { recursive:true, force:true });
  });
  const root = join(base, "repo"), task = join(base, "task worktree");
  await mkdir(root);
  const git = (...args: string[]) => execFileSync("git", ["-C",root,...args], {windowsHide:true,stdio:"pipe"});
  git("init","-q","-b","dev/0.4.10");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","base");
  git("worktree","add","-qb","task",task);
  await writeFile(join(root,"COCO.json"), '{"workspaces":[],"aggregateCommits":true}');
  assert.deepEqual(await readLegacyProjectMode(task), {workspaceEnabled:true,repositoryEnabled:true,aggregateCommits:true,configError:null});
  assert.equal(git("-C",task,"status","--porcelain").toString(), "");
  assert.deepEqual(await readLegacyProjectMode(base), nativeMode);

  const project = { projectId:"p1", projectRootPath:root, projectKind:"git", projectDisplayName:"Fixture" };
  const directory = {
    projects: { list: async () => ({ projects:[project] }) },
    workspaces: { list: async () => ({ entries:[
      { ...project, id:"root", workspaceDirectory:root },
      { ...project, id:"task", workspaceDirectory:task },
    ], pageInfo:{ hasMore:false } }) },
  } as unknown as Parameters<ProjectModes["resolve"]>[0];
  const projects: Record<string, ProjectPreference> = {};
  const modes = new ProjectModes(async () => ({ status:"ready", revision:"test", values:{ projects } }));
  await writeFile(join(task,"COCO.json"), '{"aggregateCommits":false}');
  assert.equal((await modes.resolve(directory, task, "task")).aggregateCommits, true);
  assert.equal((await modes.list(directory))[0].legacy, "categorized");

  projects.p1 = "coco";
  assert.deepEqual(await modes.resolve(directory, task, "task"), await modes.resolve(directory, root, "root"));
  assert.equal((await modes.resolve(directory, task, "archived")).repositoryEnabled, true);
  assert.equal((await modes.list(directory))[0].legacy, null);

  projects.p1 = "categorized";
  assert.equal((await modes.resolve(directory, root, "root")).aggregateCommits, true);
  assert.deepEqual(await modes.resolve(directory, base, "root"), nativeMode);

  projects.p1 = "native";
  assert.deepEqual(await modes.resolve(directory, task, "task"), { ...nativeMode, preference:"native" });
  assert.deepEqual(await modes.resolve(directory, task, "task", true), { ...nativeMode, preference:"native", workspaceEnabled:true });
});
