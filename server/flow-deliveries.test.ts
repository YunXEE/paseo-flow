import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deliveryItemSchema, inCommitScope, nodeCommitScope, scopePath } from "../shared/flow";
import { verifyActions } from "./flow-github";
import { checkCommitScope, collectDeliveries } from "./flow-deliveries";
import { materializeInput } from "./flow-inputs";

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
test("Actions 交付必须在相同仓库、工作流、提交和执行轮次下完成所有必需任务",async()=>{
  const sha="a".repeat(40),repo="example/pipeline",workflow=".github/workflows/ci.yml";
  const rule={repo,workflow,jobs:["windows","macos"]},url="https://github.com/"+repo+"/actions/runs/123";
  const record={id:123,repo,path:workflow,head_sha:sha,status:"completed",conclusion:"success",run_attempt:2};
  const jobs=rule.jobs.map(name=>({...record,name,run_id:123}));
  const read=async(path:string)=>path.includes("/jobs?")?{total_count:jobs.length,jobs}:record;
  assert.deepEqual(await verifyActions(url,rule,sha,read),{sha,attempt:2,jobs:rule.jobs});
  await assert.rejects(verifyActions(url.replace(repo,"other/repo"),rule,sha,read));
  await assert.rejects(verifyActions(url,{...rule,workflow:"different"},sha,read));
  await assert.rejects(verifyActions(url,rule,"b".repeat(40),read));
  record.status="in_progress";await assert.rejects(verifyActions(url,rule,sha,read));record.status="completed";
  for(const fail of [{run_attempt:1},{head_sha:"b".repeat(40)},{conclusion:"skipped"},{name:"wrong"}]){
    const bad={...jobs[1],...fail};
    await assert.rejects(verifyActions(url,rule,sha,async path=>path.includes("/jobs?")?{total_count:2,jobs:[jobs[0],bad]}:record));
  }
});

test("按需取回固定 Git 版本，拒绝损坏的快照和指针",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-original-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const archive=join(dir,"cache"),name="report.txt",path=join(dir,name);
  const items=[deliveryItemSchema.parse({id:"report",name,check:{type:"file"}})];
  const deliver=async()=>(await collectDeliveries(dir,items,[{itemId:"report",value:name}],1,archive)).receipts[0];
  const git=(...args:string[])=>execFileSync("git",["-C",dir,"-c","core.autocrlf=false","-c","user.name=test","-c","user.email=test@example.org","-c","commit.gpgSign=false",...args]);
  git("init","-q");
  await writeFile(path,"初稿");
  git("add",name);git("commit","-qm","initial");
  const pinned=await deliver();
  assert.equal(pinned.source?.kind,"git");
  await writeFile(path,"后稿");
  const snapshot=await deliver();
  assert.equal(snapshot.source?.kind,"snapshot");
  const files=await Promise.all([materializeInput(archive,dir,pinned),materializeInput(archive,dir,pinned)]);
  assert.equal(files[0].path,files[1].path);
  assert.equal(await readFile(files[0].path,"utf8"),"初稿");
  await writeFile(join(archive,snapshot.sha256!),"坏稿");
  await assert.rejects(materializeInput(archive,dir,snapshot),/SHA-256/);
  await assert.rejects(materializeInput(archive,dir,{...snapshot,source:{kind:"lfs",oid:"a".repeat(64),size:4,path:name}}),/原件/);
});

test("LFS 只交付指针，不在档案目录复制对象，缺指针时拒绝归档",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-pointer-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file="model.bin",archive=join(dir,"archive"),oid="c".repeat(64);
  const items=[deliveryItemSchema.parse({id:"asset",name:"asset",check:{type:"file"}})];
  const submit=()=>collectDeliveries(dir,items,[{itemId:"asset",value:file}],1,archive);
  await writeFile(join(dir,file),"version https://git-lfs.github.com/spec/v1\noid sha256:"+oid+"\nsize 12000000\n");
  assert.deepEqual((await submit()).receipts[0].source,{kind:"lfs",path:file,oid,size:12000000});
  execFileSync("git",["init","-q",dir]);
  await writeFile(join(dir,".gitattributes"),"*.bin filter=lfs\n");
  await writeFile(join(dir,file),"uncommitted-lfs-bytes");
  await assert.rejects(submit(),/LFS/);
  const {stat}=await import("node:fs/promises");
  await assert.rejects(stat(archive),{code:"ENOENT"});
});
