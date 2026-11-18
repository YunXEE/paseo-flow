import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute } from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import { nativeMode, projectConfigSchema, type ProjectMode } from "../shared/project-mode";
import { AsyncCache } from "./cache";
import { checkedPath, git } from "./git";

type Workspace = { name: string; title?: string | null };
type Lookup = (id: string) => Promise<Workspace | null>;
const roots = new AsyncCache<string>(5000, 128);

export async function resolveProjectMode(cwd: string, workspaceId: string, lookup: Lookup): Promise<ProjectMode> {
  if (!isAbsolute(cwd)) return nativeMode;
  let root: string;
  try {
    root = await roots.get(cwd, async () => (await git(cwd, ["rev-parse", "--show-toplevel"])).trim());
  } catch (error) {
    if (error instanceof Error && /not a git repository|must be run in a work tree/i.test(error.message)) return nativeMode;
    return { ...nativeMode, configError: "Git 无法读取当前工作树，请检查目录和权限。" };
  }

  try {
    const path = await checkedPath(root, "COCO.json");
    const file = await realpath(path);
    if (basename(file) !== "COCO.json" || dirname(file) !== await realpath(root)) return nativeMode;
    if (!(await stat(file)).isFile()) return { ...nativeMode, configError: "COCO.json 必须是文件" };
    const config = projectConfigSchema.parse(JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, "")));
    const allowed = config.workspaces;
    if (allowed && !allowed.includes(workspaceId)) {
      if (!workspaceId || !allowed.length) return nativeMode;
      const workspace = await lookup(workspaceId);
      if (!workspace || ![workspace.name, workspace.title].some(name => name && allowed.includes(name))) return nativeMode;
    }
    return { workspaceEnabled: true, aggregateCommits: config.aggregateCommits, configError: null };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return nativeMode;
    return { ...nativeMode, configError: "无法读取 COCO.json，请检查文件内容和工作区配置。" };
  }
}

export function projectMode(paseo: PaseoApi, cwd: string, workspaceId: string) {
  return resolveProjectMode(cwd, workspaceId, id => paseo.workspaces.ref(id).refresh());
}

export async function requireAggregate(paseo: PaseoApi, cwd: string, workspaceId: string) {
  const mode = await projectMode(paseo, cwd, workspaceId);
  if (!mode.aggregateCommits) throw new Error(mode.configError ?? "此工作区使用 Paseo 原生 diff。");
}
