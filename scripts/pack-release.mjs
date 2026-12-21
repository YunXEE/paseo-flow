import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { developerFiles, developerReference, developerStubs } from "./release-developer.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(root, ".artifacts", "release");
const npm = process.env.npm_execpath;
if (!npm) throw Error("Run npm run pack:release");
const read = async file => JSON.parse(await readFile(file, "utf8"));
const write = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + "\n");
function pack(cwd, dest) {
  const result = execFileSync(process.execPath, [npm, "pack", "--ignore-scripts", "--json", "--pack-destination", dest],
    { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  return JSON.parse(result)[0];
}

/**
 * The 开发者 page and its Git update runner belong to managed Git installations only. A release package leaves them
 * out: both entry modules add nothing, and no remaining source may still name a removed module.
 */
async function stripDeveloper(stage) {
  for (const file of developerFiles) await rm(join(stage, file));
  for (const [file, text] of Object.entries(developerStubs)) await writeFile(join(stage, file), text);
  const sources = (await readdir(stage, { recursive: true })).filter(file => /\.(?:tsx?|mjs|js)$/.test(file) && !file.split(/[\\/]/).includes("node_modules"));
  for (const file of sources) {
    const text = await readFile(join(stage, file), "utf8");
    if (developerReference.test(text)) throw Error("Release source still references the developer channel: " + file);
  }
}

await mkdir(output, { recursive: true });
const temp = await mkdtemp(join(output, "pack-"));
try {
  // Start with npm's own file selection and bundled runtime dependencies.
  const source = pack(root, temp);
  execFileSync("tar", ["-xzf", source.filename], { cwd: temp });
  const stage = join(temp, "package");
  const pkg = await read(join(stage, "package.json"));
  const manifest = await read(join(stage, "paseo-plugin.json"));
  const lock = await read(join(root, "package-lock.json"));
  const lockRoot = lock.packages[""] ?? {};
  if (pkg.name !== lock.name || pkg.version !== lock.version || pkg.name !== lockRoot.name || pkg.version !== lockRoot.version)
    throw Error("package-lock.json is out of sync");
  const replica = await readFile(join(stage, "shared", "flow-replica.ts"), "utf8");
  if (!replica.includes(`export const flowVersion = "${pkg.version}";`)) throw Error("flowVersion in shared/flow-replica.ts differs from package.json");
  await stripDeveloper(stage);
  delete pkg.private;
  delete pkg.devDependencies;
  delete pkg.scripts;
  pkg.files.push("npm-shrinkwrap.json");
  // Git installs dependencies during preparation. The npm and offline artifact already contains them.
  delete manifest.build;
  const packages = Object.fromEntries(Object.entries(lock.packages).filter(([, dep]) => !dep.dev));
  delete packages[""].devDependencies;
  for (const path of Object.keys(packages).filter(Boolean)) {
    const bundled = await read(join(stage, path, "package.json"));
    if (bundled.version !== packages[path].version) throw Error("Bundled dependency differs from lock: " + path);
  }
  await write(join(stage, "package.json"), pkg);
  await write(join(stage, "paseo-plugin.json"), manifest);
  await write(join(stage, "npm-shrinkwrap.json"), { ...lock, packages });
  const result = pack(stage, temp);
  if (!result.files.some(file => file.path === "npm-shrinkwrap.json")) throw Error("Runtime lock missing from npm package");
  const artifact = join(output, result.filename);
  await copyFile(join(temp, result.filename), artifact);
  console.log(artifact);
  console.log(result.integrity);
} finally {
  await rm(temp, { recursive: true, force: true });
}
