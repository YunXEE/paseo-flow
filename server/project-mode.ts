import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute } from "node:path";
import { nativeMode, projectConfigSchema, type ProjectMode } from "../shared/project-mode";
import { AsyncCache } from "./cache";
import { checkedPath, git } from "./git";

const configName = "COCO.json";
const mainBranches = ["main", "master"];
const repositories = new AsyncCache<{root:string; gitDir:string}>(5000, 128);
const branchConfigs = new AsyncCache<string | null>(5000, 128);

async function readCheckoutConfig(root: string): Promise<string | null> {
  try {
    const path = await checkedPath(root, configName);
    const file = await realpath(path);
    if (basename(file) !== configName || dirname(file) !== await realpath(root)) return null;
    if (!(await stat(file)).isFile()) throw new Error("COCO.json 必须是文件");
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function readRepositoryConfig(root: string): Promise<string | null> {
  const worktrees: {path:string; branch?:string}[] = [];
  const listed = await git(root, ["worktree", "list", "--porcelain", "-z"]);
  for (const record of listed.split("\0\0")) {
    const fields = record.split("\0");
    if (!fields[0].startsWith("worktree ") || fields.includes("bare")) continue;
    const branch = fields.find(field => field.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length);
    worktrees.push({branch, path:fields[0].slice("worktree ".length)});
  }
  for (const branch of mainBranches) {
    const checkout = worktrees.find(tree => tree.branch === branch);
    if (!checkout) continue;
    const content = await readCheckoutConfig(checkout.path);
    if (content !== null) return content;
  }

  const refs = mainBranches.flatMap(branch => ["refs/heads/" + branch, "refs/remotes/origin/" + branch]);
  const existing = new Set((await git(root,["for-each-ref", "--format=%(refname)", ...refs])).split(/\r?\n/));
  for (const ref of refs) {
    if (!existing.has(ref)) continue;
    const entry = (await git(root, ["ls-tree", ref, "--", configName])).trimEnd();
    if (!entry) continue;
    const blob = /^100(?:644|755) blob ([0-9a-f]+)\tCOCO\.json$/.exec(entry)?.[1];
    if (!blob) throw new Error("COCO.json 必须是文件");
    return git(root, ["cat-file", "blob", blob]);
  }
  for (const {path,branch} of worktrees) {
    if (path === root || (branch && mainBranches.includes(branch))) continue;
    const content = await readCheckoutConfig(path);
    if (content !== null) return content;
  }
  return null;
}

export async function resolveProjectMode(cwd: string, flowWorkspace = false): Promise<ProjectMode> {
  const fallback = flowWorkspace ? { ...nativeMode, workspaceEnabled: true } : nativeMode;
  if (!isAbsolute(cwd)) return fallback;
  let repo: {root:string; gitDir:string};
  try {
    repo = await repositories.get(cwd, async () => {
      const [root,gitDir] = (await git(cwd,["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"])).trimEnd().split(/\r?\n/);
      return {root,gitDir};
    });
  } catch (error) {
    if (error instanceof Error && /not a git repository|must be run in a work tree/i.test(error.message)) return fallback;
    return { ...fallback, configError: "Git 无法读取当前工作树，请检查目录和权限。" };
  }

  try {
    const content = await readCheckoutConfig(repo.root) ?? await branchConfigs.get(repo.gitDir, () => readRepositoryConfig(repo.root));
    if (content === null) return fallback;
    const config = projectConfigSchema.parse(JSON.parse(content.replace(/^\uFEFF/, "")));
    return { workspaceEnabled: true, repositoryEnabled: true, aggregateCommits: config.aggregateCommits, configError: null };
  } catch (error) {
    const configError = error instanceof Error && error.message === "COCO.json 必须是文件"
      ? error.message : "无法读取 COCO.json，请检查文件内容和工作区配置。";
    return { ...fallback, configError };
  }
}
