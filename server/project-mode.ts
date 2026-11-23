import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative } from "node:path";
import type { PaseoApi, PaseoProject, PaseoWorkspace } from "@getpaseo/client";
import type { PluginServerContext, PluginSettingsState } from "@getpaseo/plugin/server";
import { projectConfigSchema, projectModeFromPreference, projectSettings, projectSettingsCatalogRpc, projectSettingsChanged, type ProjectPreference } from "../shared/project-mode";
import { AsyncCache } from "./cache";
import { checkedPath, git } from "./git";

const configName = "COCO.json";
const mainBranches = ["main", "master"];
const repositories = new AsyncCache<{root:string; gitDir:string} | null>(15000, 128);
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

function repositoryIdentity(cwd: string) {
  if (!isAbsolute(cwd)) return Promise.resolve(null);
  return repositories.get(cwd, async () => {
    try {
      const [root, gitDir] = (await git(cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"])).trimEnd().split(/\r?\n/);
      return { root, gitDir: await realpath(gitDir) };
    } catch (error) {
      if (error instanceof Error && /not a git repository|must be run in a work tree/i.test(error.message)) return null;
      throw error;
    }
  });
}

export async function readLegacyProjectMode(cwd: string) {
  let repo;
  try { repo = await repositoryIdentity(cwd); }
  catch { return projectModeFromPreference("native", false, "Git 无法读取当前工作树，请检查目录和权限。"); }
  if (!repo) return projectModeFromPreference("native");
  try {
    const content = await readCheckoutConfig(repo.root) ?? await branchConfigs.get(repo.gitDir, () => readRepositoryConfig(repo.root));
    if (content === null) return projectModeFromPreference("native");
    const config = projectConfigSchema.parse(JSON.parse(content.replace(/^\uFEFF/, "")));
    return projectModeFromPreference(config.aggregateCommits ? "categorized" : "coco");
  } catch (error) {
    const configError = error instanceof Error && error.message === "COCO.json 必须是文件"
      ? error.message : "无法读取 COCO.json，请检查文件内容和工作区配置。";
    return projectModeFromPreference("native", false, configError);
  }
}

type Project = Pick<PaseoProject, "projectId" | "projectRootPath" | "projectKind">;
type Workspace = Project & Pick<PaseoWorkspace, "workspaceDirectory">;
type Directory = Pick<PaseoApi, "projects" | "workspaces">;
type Settings = PluginSettingsState<typeof projectSettings.schema>;
const samePath = (a: string, b: string) => isAbsolute(a) && isAbsolute(b) && relative(a, b) === "";

export class ProjectModes {
  private projects = new AsyncCache<PaseoProject[]>(10000, 1);
  private workspaces = new AsyncCache<Map<string, Workspace>>(5000, 1);
  private legacy = new AsyncCache<Awaited<ReturnType<typeof readLegacyProjectMode>>>(60000, 128);

  constructor(private readonly readSettings: () => Promise<Settings>) {}

  private catalog(paseo: Directory) {
    return this.projects.get("projects", async () => (await paseo.projects.list()).projects);
  }

  private async workspace(paseo: Directory, id: string) {
    if (!id) return undefined;
    const directory = await this.workspaces.get("workspaces", async () => {
      const entries = new Map<string, Workspace>();
      const cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await paseo.workspaces.list({ filter: { includeBackground: true }, page: { limit: 200, cursor } });
        for (const { id, projectId, projectKind, projectRootPath, workspaceDirectory } of page.entries) {
          entries.set(id, { projectId, projectKind, projectRootPath, workspaceDirectory });
        }
        cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined;
        if (page.pageInfo.hasMore && (!cursor || cursors.has(cursor))) throw new Error("Paseo 工作区目录分页异常。");
        if (cursor) cursors.add(cursor);
      } while (cursor);
      return entries;
    });
    return directory.get(id);
  }

  private async identify(paseo: Directory, cwd: string, workspaceId: string): Promise<Project | undefined> {
    const workspace = await this.workspace(paseo, workspaceId);
    if (workspace && (!cwd || samePath(cwd, workspace.workspaceDirectory ?? "") || samePath(cwd, workspace.projectRootPath))) return workspace;
    if (!isAbsolute(cwd)) return undefined;
    const repo = await repositoryIdentity(cwd);
    if (workspace?.projectKind === "git" && repo) {
      const owning = await repositoryIdentity(workspace.workspaceDirectory || workspace.projectRootPath).catch(() => null);
      if (owning && samePath(repo.gitDir, owning.gitDir)) return workspace;
    }
    const projects = await this.catalog(paseo);
    const exact = projects.filter(p => samePath(repo?.root ?? cwd, p.projectRootPath));
    if (exact.length === 1) return exact[0];
    if (!repo) return undefined;
    const candidates = await Promise.all(projects.filter(p => p.projectKind === "git").map(async project => ({
      project, identity: await repositoryIdentity(project.projectRootPath).catch(() => null),
    })));
    const matches = candidates.filter(({identity}) => identity && samePath(repo.gitDir, identity.gitDir));
    return matches.length === 1 ? matches[0].project : undefined;
  }

  private legacyMode(project: Project) {
    return this.legacy.get(project.projectRootPath, () => readLegacyProjectMode(project.projectRootPath));
  }

  async resolve(paseo: Directory, cwd: string, workspaceId: string, flowWorkspace = false) {
    try {
      const project = await this.identify(paseo, cwd, workspaceId);
      if (!project) return projectModeFromPreference("native", flowWorkspace);
      const settings = await this.readSettings();
      if (settings.status !== "ready") return projectModeFromPreference("native", flowWorkspace, settings.error);
      const mode = Object.hasOwn(settings.values.projects, project.projectId) ? settings.values.projects[project.projectId] : undefined;
      if (mode) {
        const preference = mode === "categorized" && project.projectKind !== "git" ? "coco" : mode;
        return { ...projectModeFromPreference(preference, flowWorkspace), preference };
      }
      if (project.projectKind !== "git") return projectModeFromPreference("native", flowWorkspace);
      const canonical = (await this.catalog(paseo)).find(item => item.projectId === project.projectId) ?? project;
      const old = await this.legacyMode(canonical);
      return { ...old, workspaceEnabled: old.workspaceEnabled || flowWorkspace };
    } catch {
      return projectModeFromPreference("native", flowWorkspace, "无法读取此 Paseo 项目的设置，请刷新重试。");
    }
  }

  async list(paseo: Directory) {
    const [projects, settings] = await Promise.all([this.catalog(paseo), this.readSettings()]);
    if (settings.status !== "ready") throw Error(settings.error);
    return Promise.all(projects.map(async project => {
      const git = project.projectKind === "git", id = project.projectId;
      const old = git && !Object.hasOwn(settings.values.projects, id) ? await this.legacyMode(project) : null;
      const legacy: ProjectPreference | null = old?.repositoryEnabled ? (old.aggregateCommits ? "categorized" : "coco") : null;
      return { id, name: project.projectCustomName || project.projectDisplayName, root: project.projectRootPath, git, legacy, error: old?.configError ?? null };
    }));
  }
}

export function contributeProjectModes(server: PluginServerContext) {
  const settings = server.registerSettings(projectSettings);
  let current: Settings | undefined;
  let loading: Promise<Settings> | undefined;
  async function read() {
    return current ?? (loading ??= settings.read().then(initial => current ??= initial).finally(() => { loading = undefined; }));
  }
  const dispose = settings.subscribe(next => { current = next; });
  const modes = new ProjectModes(read);
  server.handle(projectSettingsCatalogRpc, (_, { paseo }) => modes.list(paseo));
  server.handle(projectSettingsChanged, (_, { push, signal }) => {
    const emit = (next: Settings) => signal.aborted ? undefined : push({ revision: next.revision });
    const unsubscribe = settings.subscribe(emit);
    signal.addEventListener("abort", unsubscribe, { once: true });
    void read().then(initial => emit(current ?? initial)).catch(() => {});
  });
  return { modes, dispose };
}
