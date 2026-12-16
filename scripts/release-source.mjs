// Pure selection rules shared by CI tests and the read-only source job.
// Publish only the version PR the maintainer merged, never a fork or a direct push.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

const repo = "YunXEE/paseo-flow";
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const shaPattern = /^[a-f0-9]{40}$/;

export function releasePR(pulls, sha, version) {
  assert(shaPattern.test(sha) && semver.test(version), "Invalid commit or version");
  const matches = pulls.filter(pr => pr.merged_at && pr.merge_commit_sha === sha &&
    pr.base.repo?.full_name === repo && pr.base.ref === "main" &&
    pr.head.repo?.full_name === repo && pr.head.ref === "dev/" + version);
  assert(matches.length <= 1, "Ambiguous release PR");
  return matches[0]?.number;
}

export function verifyRun(run, id, sha, jobs, artifacts, version) {
  assert.equal(run.id, id);
  assert.equal(run.path, ".github/workflows/ci.yml");
  assert.equal(run.repository.full_name, repo);
  assert.equal(run.head_repository.full_name, repo);
  assert.equal(run.head_sha, sha);
  assert.equal(run.head_branch, "main");
  assert.equal(run.event, "push");
  assert.equal(run.status, "completed");
  assert.equal(run.conclusion, "success");
  for (const name of ["test (windows)", "test (macos)", "package"]) {
    const found = jobs.filter(j => j.name === name);
    assert.equal(found.length, 1, "Missing or repeated job " + name);
    assert.equal(found[0].conclusion, "success", name + " did not pass");
  }
  const found = artifacts.filter(a => a.name === "paseo-flow-" + version && a.expired === false);
  assert.equal(found.length, 1, "Expected one unexpired CI package");
  assert(Number.isSafeInteger(found[0].id));
  return found[0].id;
}

export function verifyManifest(m, {version, sha, id, hash, integrity, size}) {
  assert.equal(m.schema, 1);
  assert.equal(m.package, "paseo-flow");
  assert.equal(m.version, version);
  assert.equal(m.file, "paseo-flow-" + version + ".tgz");
  assert.equal(m.channel, "release-source");
  assert.equal(m.source.repository, repo);
  assert.equal(m.source.event, "push");
  assert.equal(m.source.ref, "refs/heads/main");
  assert.equal(m.source.commit, sha);
  assert.equal(m.run.id, id);
  assert.equal(m.run.workflow, repo + "/.github/workflows/ci.yml@refs/heads/main");
  assert.equal(m.size, size);
  assert.equal(m.sha256, hash);
  assert.equal(m.integrity, integrity);
}

export function selectSource(env, event, version, get) {
  assert.equal(env.GITHUB_REPOSITORY, repo);
  const automatic = env.GITHUB_EVENT_NAME === "workflow_run";
  const sha = env.GITHUB_SHA;
  assert(shaPattern.test(sha) && semver.test(version));
  if (automatic) {
    if (event.workflow_run.head_sha !== sha || env.GITHUB_REF !== "refs/heads/main") return;
    assert.equal(event.workflow_run.head_repository.full_name, repo);
  } else {
    assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
    assert.equal(env.GITHUB_REF, "refs/tags/v" + version);
  }
  const id = Number(automatic ? event.workflow_run.id : event.inputs.ci_run);
  assert(Number.isSafeInteger(id) && id > 0);
  if (get("git/ref/heads/main").object.sha !== sha) {
    if (automatic) return;
    throw Error("main advanced since CI");
  }
  const pr = releasePR(get("commits/" + sha + "/pulls?per_page=100"), sha, version);
  if (!pr && automatic) return;
  assert(pr, "No merged version PR");
  const detail = get("pulls/" + pr);
  assert.equal(releasePR([detail], sha, version), pr);
  assert.equal(detail.merged_by?.login, "YunXEE", "Expected a maintainer merge");
  const base = "actions/runs/" + id;
  const run = get(base);
  const artifact = verifyRun(run, id, sha, get(base + "/jobs?filter=latest&per_page=100").jobs,
    get(base + "/artifacts?per_page=100").artifacts, version);
  return {version, tag:"v" + version, commit:sha, pr, run_id:id, artifact_id:artifact};
}

if (import.meta.main) {
  const env = process.env;
  const get = path => JSON.parse(execFileSync("gh", ["api", "repos/" + repo + "/" + path],
    {encoding:"utf8", maxBuffer: 8 * 1024 * 1024}));
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.equal(pkg.name, "paseo-flow");
  const selected = selectSource(env, event, pkg.version, get);
  if (selected) {
    for (const [key, value] of Object.entries(selected)) appendFileSync(env.GITHUB_OUTPUT, key + "=" + value + "\n");
    console.log(selected);
  } else {
    const note = "No release: not the current main commit of a merged dev/" + pkg.version + " PR.";
    console.log(note);
    appendFileSync(env.GITHUB_STEP_SUMMARY, note + "\n");
  }
}
