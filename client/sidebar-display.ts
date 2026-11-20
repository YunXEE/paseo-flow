import { z } from "zod";
import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";

export const displaySchema = z.object({
  grouping: z.enum(["project", "status"]).default("project"),
  sort: z.enum(["manual", "created", "lastPrompt"]).default("created"),
  title: z.enum(["title", "branch"]).default("title"),
  branch: z.boolean().default(true), project: z.boolean().default(true), host: z.boolean().default(true),
  changeRequest: z.boolean().default(true), services: z.boolean().default(true),
  checks: z.enum(["iconAndText", "icon", "none"]).default("iconAndText"),
  trailing: z.enum(["diff", "timestamp", "none"]).default("diff"),
  background: z.boolean().default(false),
  hostFilters: z.array(z.string()).default([]), projectFilters: z.array(z.string()).default([]),
  collapsedProjects: z.array(z.string()).default([]),
  projectOrder: z.array(z.string()).default([]),
  order: z.record(z.string(), z.array(z.string())).default({}),
});
export type SidebarDisplay = z.infer<typeof displaySchema>;
export const defaultDisplay = displaySchema.parse({});
export type Choice = { key: string; name: string };
export type Placement = Choice & { hostId: string; identity?: string; customName?: string | null };
export type SidebarProject = Choice & { placements: Placement[] };
export type DirectoryRow = {
  key: string; name: string; placement: string; hostId: string; status: WorkspaceIndicator;
  created?: string | null; prompt?: string | null; statusAt?: string | null; pinned?: string | null; background?: boolean;
  position?: { rank: number; pinned: boolean };
};
export type DirectorySection = {
  key: string; kind: "pinned" | "status" | "project"; project?: SidebarProject; status?: WorkspaceIndicator; rows: DirectoryRow[];
};
const statusOrder: WorkspaceIndicator[] = ["needs_input", "failed", "attention", "running", "done"];
export const projectStatusPriority: WorkspaceIndicator[] = ["needs_input", "failed", "running", "attention"];
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const compareName = (a: Choice, b: Choice) => collator.compare(a.name, b.name) || a.key.localeCompare(b.key);
const time = (date?: string | null) => date ? Date.parse(date) || 0 : 0;
const newest = (a?: string | null, b?: string | null) => time(b) - time(a);
function byTitle(a: string, b: string, keyA: string, keyB: string) {
  return collator.compare(a, b) || keyA.localeCompare(keyB);
}

type OrderingSnapshot = Pick<PluginWorkspaceSnapshot, "ref" | "title" | "name" | "projectDisplayName" | "createdAt" | "lastPromptAt" | "statusEnteredAt" | "pinnedAt">;

export function workspaceOrder(prefs: Pick<SidebarDisplay, "sort" | "grouping">) {
  return (a: OrderingSnapshot, b: OrderingSnapshot) => {
    if (!!a.pinnedAt !== !!b.pinnedAt) return a.pinnedAt ? -1 : 1;
    if (a.pinnedAt || prefs.grouping === "status") {
      const order = a.pinnedAt ? newest(a.pinnedAt, b.pinnedAt) :
        newest(a.statusEnteredAt, b.statusEnteredAt) || a.projectDisplayName.localeCompare(b.projectDisplayName);
      return order || byTitle(a.title || a.name, b.title || b.name, a.ref.key, b.ref.key);
    }
    const order = prefs.sort === "lastPrompt"
      ? newest(a.lastPromptAt ?? a.createdAt, b.lastPromptAt ?? b.createdAt)
      : newest(a.createdAt, b.createdAt);
    return order || a.ref.key.localeCompare(b.ref.key);
  };
}
export const toggleKey = (keys: string[], key: string) => keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key];

export function formatRowTime(value?: string | null, now = Date.now()) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  const minutes = Math.max(0, Math.floor((now - Date.parse(value)) / 60000));
  if (!minutes) return "now";
  if (minutes < 60) return minutes + "m";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h";
  if (minutes < 7 * 1440) return Math.floor(minutes / 1440) + "d";
  const date = new Date(value);
  return date.toLocaleDateString("en-US", { month: "short" }) + " " + date.getDate();
}

// One checkout on each host can share a project. Two checkouts of the same origin on one host stay distinct.
export function projectCatalog(placements: readonly Placement[]): SidebarProject[] {
  const counts = new Map<string, number>();
  const occurrence = (p: Placement) => JSON.stringify([p.hostId, p.identity]);
  for (const p of placements) counts.set(occurrence(p), (counts.get(occurrence(p)) ?? 0) + 1);
  const groups = new Map<string, SidebarProject>();
  for (const p of placements) {
    const shared = p.identity && counts.get(occurrence(p)) === 1;
    const key = shared ? "project:" + p.identity : "placement:" + p.key;
    const group = groups.get(key);
    if (group) group.placements.push(p);
    else groups.set(key, { key, name: p.name, placements: [p] });
  }
  for (const p of groups.values()) p.name = p.placements.find(x => x.customName)?.customName || p.name;
  return [...groups.values()].sort(compareName);
}

export function sidebarSections(projects: readonly SidebarProject[], rows: readonly DirectoryRow[], prefs: SidebarDisplay): DirectorySection[] {
  const hosts = new Set(prefs.hostFilters);
  const selected = new Set(prefs.projectFilters.filter(key => projects.some(p => p.key === key)));
  const byPlacement = new Map<string, string>();
  const projectNames = new Map<string, string>();
  const sections = new Map<string, DirectorySection>();
  for (const project of projects) {
    if (selected.size && !selected.has(project.key)) continue;
    const placements = project.placements.filter(p => !hosts.size || hosts.has(p.hostId));
    if (!placements.length) continue;
    for (const p of placements) { byPlacement.set(p.key, project.key); projectNames.set(p.key, project.name); }
    if (prefs.grouping === "project") sections.set(project.key, {
      kind: "project", key: project.key, project: { ...project, placements }, rows: [],
    });
  }
  const pinned: DirectorySection = { key: "pinned", kind: "pinned", rows: [] };
  for (const row of rows) {
    const project = byPlacement.get(row.placement);
    if (!project || (row.background && !prefs.background)) continue;
    if (row.position?.pinned ?? row.pinned) { pinned.rows.push(row); continue; }
    if (prefs.grouping === "project") sections.get(project)!.rows.push(row);
    else {
      if (!sections.has(row.status)) sections.set(row.status, { kind: "status", key: row.status, status: row.status, rows: [] });
      sections.get(row.status)!.rows.push(row);
    }
  }
  const result = [...sections.values()];
  if (prefs.grouping === "status") result.sort((a, b) => statusOrder.indexOf(a.status!) - statusOrder.indexOf(b.status!));
  else if (prefs.projectOrder.length) {
    const ranks = new Map(prefs.projectOrder.map((k, i) => [k, i]));
    result.sort((a, b) => (ranks.get(a.key) ?? Infinity) - (ranks.get(b.key) ?? Infinity));
  }
  if (pinned.rows.length) result.unshift(pinned);
  for (const group of result) {
    const manual = new Map((prefs.order[group.key] ?? []).map((k, i) => [k, i]));
    group.rows.sort((a, b) => {
      if (group.kind === "project" && prefs.sort === "manual") {
        const rank = (manual.get(a.key) ?? Infinity) - (manual.get(b.key) ?? Infinity);
        if (rank) return rank;
      }
      if (a.position && b.position) return a.position.rank - b.position.rank;
      if (group.kind === "pinned") return newest(a.pinned, b.pinned) || compareName(a, b);
      if (group.kind === "status") return newest(a.statusAt, b.statusAt)
        || (projectNames.get(a.placement) || "").localeCompare(projectNames.get(b.placement) || "") || compareName(a, b);
      const timestamp = (r: DirectoryRow) => time(prefs.sort === "lastPrompt" ? r.prompt ?? r.created : r.created);
      return timestamp(b) - timestamp(a) || a.key.localeCompare(b.key);
    });
  }
  return result;
}

export function reorder(keys: string[], from: string, to: string, saved: string[] = []) {
  const start = keys.indexOf(from), end = keys.indexOf(to);
  if (start < 0 || end < 0 || start === end) return keys;
  const next = keys.slice();
  next.splice(start, 1);
  next.splice(end, 0, from);
  if (!saved.length) return next;
  const visible = new Set(keys);
  const full = [...new Set([...saved, ...keys])];
  let i = 0;
  return full.map(key => visible.has(key) ? next[i++] : key);
}
