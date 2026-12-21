import test from "node:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { selectSource, verifyManifest } from "./release-source.mjs";
import { developerFiles, developerPaths, developerReference, developerStubs } from "./release-developer.mjs";

const repo = {full_name:"YunXEE/paseo-flow"};
const {version} = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const sha = "a".repeat(40);
function fixture() {
  const env = {GITHUB_REPOSITORY:repo.full_name, GITHUB_SHA:sha, GITHUB_EVENT_NAME:"workflow_run", GITHUB_REF:"refs/heads/main"};
  const pr = {number:13, merged_at:"2026-01-01T00:00:00Z", merged_by:{login:"YunXEE"}, merge_commit_sha:sha,
    head:{repo, ref:"dev/" + version}, base:{repo, ref:"main"}};
  const run = {id:42, path:".github/workflows/ci.yml",repository:repo,head_repository:repo,head_sha:sha,
    event:"push",head_branch:"main",status:"completed",conclusion:"success"};
  const jobs = ["test (windows)", "test (macos)", "package"].map(name=>({name,conclusion:"success"}));
  const artifact = {id:23,name:"paseo-flow-" + version,expired:false};
  const refs = {object:{sha}};
  const entries = {
    "git/ref/heads/main":refs,
    ["commits/" + sha + "/pulls?per_page=100"]:[pr], "pulls/13":pr,
    "actions/runs/42":run, "actions/runs/42/jobs?filter=latest&per_page=100":{jobs},
    "actions/runs/42/artifacts?per_page=100":{artifacts:[artifact]}
  };
  const event = {workflow_run:structuredClone(run), inputs:{ci_run:"42"}};
  const select = () => selectSource(env, event, version, path => {
    assert(Object.hasOwn(entries,path),path);
    return entries[path];
  });
  return {env,event,run,pr,jobs,artifact,refs,select};
}

test("tag approval rechecks exactly the CI run selected on main", () => {
  const {env,select,refs} = fixture();
  const chosen = select();
  assert.deepEqual(chosen,{version,tag:"v"+version,commit:sha,pr:13,run_id:42,artifact_id:23});
  env.GITHUB_EVENT_NAME = "workflow_dispatch";
  assert.throws(select);
  env.GITHUB_REF = "refs/tags/v"+version;
  assert.deepEqual(select(),chosen);
  refs.object.sha = "b".repeat(40);
  assert.throws(select);
});
test("unmerged, unrelated, old, fork and wrong-version pushes cannot start a release", () => {
  for (const mutate of [f=>f.pr.merged_at=null, f=>f.pr.merge_commit_sha="old", f=>f.pr.head.repo=null,
    f=>f.pr.head.ref="dev/1.7.3", f=>f.pr.head.ref="fix/"+version, f=>f.pr.base.ref="dev",
    f=>f.event.workflow_run.head_sha="old", f=>f.refs.object.sha="new"]) {
    const f=fixture(); mutate(f); assert.equal(f.select(),undefined);
  }
});
test("untrusted source, missing checks, stale or swapped packages fail closed", () => {
  for (const mutate of [f=>f.run.path="ci.yml", f=>f.run.head_sha="wrong", f=>f.run.event="pull_request",
    f=>f.run.head_repository={full_name:"other/repo"}, f=>f.run.head_branch="dev/"+version,
    f=>f.run.conclusion="failure", f=>f.jobs.pop(), f=>f.jobs.push(f.jobs[0]),
    f=>f.jobs[1].conclusion="skipped", f=>f.jobs[0].conclusion="cancelled", f=>f.artifact.expired=true,
    f=>f.artifact.name="paseo-flow-1.7.1", f=>f.pr.merged_by.login="someone-else"]) {
    const f=fixture(); mutate(f); assert.throws(f.select);
  }
});
test("manifest must bind the tarball to the approved version, bytes, commit and main run", () => {
  const m={schema:1,package:"paseo-flow",version,file:"paseo-flow-"+version+".tgz",channel:"release-source",
    source:{repository:repo.full_name,event:"push",ref:"refs/heads/main",commit:sha},
    run:{id:42,workflow:repo.full_name+"/.github/workflows/ci.yml@refs/heads/main"},
    size:100,sha256:"sha",integrity:"integrity"};
  const expected={version,sha,id:42,hash:"sha",integrity:"integrity",size:100};
  verifyManifest(m,expected);
  for(const mutate of [v=>v.source.commit="wrong",v=>v.source.event="pull_request",
    v=>v.channel="acceptance-candidate",v=>v.run.id++,v=>v.size++,v=>v.version="1.7.1",
    v=>v.sha256="changed",v=>v.integrity="changed",v=>v.run.workflow="other"]) {
    const copy=structuredClone(m); mutate(copy); assert.throws(()=>verifyManifest(copy,expected));
  }
});

test("release packages leave out the developer channel and nothing else still names it", () => {
  const root = new URL("../", import.meta.url);
  for (const file of [...developerFiles, ...Object.keys(developerStubs)]) assert(existsSync(new URL(file, root)), file);
  const removed = new Set([...developerFiles, ...Object.keys(developerStubs)]);
  const shipped = ["index.client.tsx", "index.server.ts", ...["client", "server", "shared"].flatMap(dir =>
    readdirSync(new URL(dir, root)).filter(name => /\.tsx?$/.test(name) && !/\.test\./.test(name)).map(name => dir + "/" + name))]
    .filter(file => !removed.has(file) && file !== "server/plugin-smoke.ts");
  for (const file of shipped) assert(!developerReference.test(readFileSync(new URL(file, root), "utf8")), file);
  for (const text of Object.values(developerStubs)) assert(!developerReference.test(text) && /export function contributeDeveloper/.test(text));
  assert(developerReference.test('import { DevUpdates } from "./flow-developer";'));
  assert(!developerReference.test('import { contributeDeveloper } from "./client/flow-developer-entry";'));
  assert.deepEqual(developerPaths(["package/client/flow-developer.tsx", "package/client/flow-developer-entry.tsx", "package/shared/flow.ts"]),
    ["client/flow-developer.tsx"]);
});
