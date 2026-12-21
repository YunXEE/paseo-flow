// Run in the read-only job, before the tag or any approval request.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { verifyManifest } from "./release-source.mjs";
import { developerPaths } from "./release-developer.mjs";

export function verifyFiles(dir, version, sha, id) {
  const stem = "paseo-flow-" + version;
  const file = stem + ".tgz", manifest = stem + ".manifest.json";
  assert.deepEqual(readdirSync(dir).sort(), [manifest, file], "Unexpected CI artifact contents");
  for (const name of [manifest, file]) assert(lstatSync(join(dir, name)).isFile());
  const tarball = join(dir, file);
  const bytes = readFileSync(tarball);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64");
  const raw = readFileSync(join(dir, manifest));
  verifyManifest(JSON.parse(raw), {version, sha, id, hash, integrity, size:bytes.length});
  const pkg = JSON.parse(execFileSync("tar", ["-xOzf", tarball, "package/package.json"], { encoding:"utf8" }));
  assert.equal(pkg.name, "paseo-flow");
  assert.equal(pkg.version, version);
  for (const key of ["private", "scripts", "devDependencies"]) assert(!(key in pkg), key + " in tarball");
  const listing = execFileSync("tar", ["-tzf", tarball], { encoding:"utf8", maxBuffer:32 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean);
  assert.deepEqual(developerPaths(listing), [], "Developer channel in tarball");
  return {file, sha256:hash, integrity, manifest_hash:createHash("sha256").update(raw).digest("hex")};
}

if (import.meta.main) {
  const env = process.env;
  const files = verifyFiles(env.CI_DIR, env.VERSION, env.COMMIT, Number(env.RUN_ID));
  for (const [key, value] of Object.entries(files)) appendFileSync(env.GITHUB_OUTPUT, key + "=" + value + "\n");
  appendFileSync(env.GITHUB_STEP_SUMMARY, [
    "### " + files.file, "",
    "Merged PR #" + env.PR + " · main " + env.COMMIT,
    "[CI run](" + env.GITHUB_SERVER_URL + "/" + env.GITHUB_REPOSITORY + "/actions/runs/" + env.RUN_ID + ")",
    "", "SHA-256: `" + files.sha256 + "`", "", "Integrity: `" + files.integrity + "`", "",
  ].join("\n"));
  console.log(files);
}
