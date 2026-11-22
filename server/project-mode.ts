import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute } from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import { nativeMode, projectConfigSchema, type ProjectMode } from "../shared/project-mode";
import { AsyncCache } from "./cache";
import { checkedPath, git } from "./git";

type Workspace = { name: string; title?: string | null };
type Lookup = (id: string) => Promise<Workspace | null>;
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

async function readMainBranchConfig(root: string): Promise<string | null> {
  const worktrees = new Map<string, string>();
  const listed = await git(root, ["worktree", "list", "--porcelain", "-z"]);
  for (const record of listed.split("\0\0")) {
    const fields = record.split("\0");
    const branch = fields.find(field => field.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length);
    if (branch && fields[0].startsWith("worktree ")) worktrees.set(branch, fields[0].slice("worktree ".length));
  }
  for (const branch of mainBranches) {
    const checkout = worktrees.get(branch);
    if (!checkout) continue;
    const content = await readCheckoutConfig(checkout);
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
  return null;
}

export async function resolveProjectMode(cwd: string, workspaceId: string, lookup: Lookup): Promise<ProjectMode> {
  if (!isAbsolute(cwd)) return nativeMode;
  let repo: {root:string; gitDir:string};
  try {
    repo = await repositories.get(cwd, async () => {
      const [root,gitDir] = (await git(cwd,["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"])).trimEnd().split(/\r?\n/);
      return {root,gitDir};
    });
  } catch (error) {
    if (error instanceof Error && /not a git repository|must be run in a work tree/i.test(error.message)) return nativeMode;
    return { ...nativeMode, configError: "Git 无法读取当前工作树，请检查目录和权限。" };
  }

  try {
    const content = await readCheckoutConfig(repo.root) ?? await branchConfigs.get(repo.gitDir, () => readMainBranchConfig(repo.root));
    if (content === null) return nativeMode;
    const config = projectConfigSchema.parse(JSON.parse(content.replace(/^\uFEFF/, "")));
    const allowed = config.workspaces;
    if (allowed && !allowed.includes(workspaceId)) {
      if (!workspaceId || !allowed.length) return nativeMode;
      const workspace = await lookup(workspaceId);
      if (!workspace || ![workspace.name, workspace.title].some(name => name && allowed.includes(name))) return nativeMode;
    }
    return { workspaceEnabled: true, aggregateCommits: config.aggregateCommits, configError: null };
  } catch (error) {
    const configError = error instanceof Error && error.message === "COCO.json 必须是文件"
      ? error.message : "无法读取 COCO.json，请检查文件内容和工作区配置。";
    return { ...nativeMode, configError };
  }
}

export function projectMode(paseo: PaseoApi, cwd: string, workspaceId: string) {
  return resolveProjectMode(cwd, workspaceId, id => paseo.workspaces.ref(id).refresh());
}

export async function requireAggregate(paseo: PaseoApi, cwd: string, workspaceId: string) {
  const mode = await projectMode(paseo, cwd, workspaceId);
  if (!mode.aggregateCommits) throw new Error(mode.configError ?? "此工作区使用 Paseo 原生 diff。");
}
