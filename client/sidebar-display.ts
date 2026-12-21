import { z } from "zod";
import type { WorkspaceIndicator } from "@getpaseo/plugin";

/** Since Paseo 0.22, a workspace can be listed without a project placement. */
export function workspaceGroups(w: { indicator: WorkspaceIndicator; project: { key: string } | null }) {
  return w.project ? [w.indicator, "project:" + w.project.key, "all"] : [w.indicator, "all"];
}

export const displaySchema = z.object({
  title: z.enum(["title", "branch"]).default("title"),
  branch: z.boolean().default(true), project: z.boolean().default(true), host: z.boolean().default(true),
  changeRequest: z.boolean().default(true), services: z.boolean().default(true),
  checks: z.enum(["iconAndText", "icon", "none"]).default("iconAndText"),
  trailing: z.enum(["diff", "timestamp", "none"]).default("diff"),
  background: z.boolean().default(false), archive: z.boolean().default(false),
  hostFilters: z.array(z.string()).default([]), projectFilters: z.array(z.string()).default([]),
});
export type SidebarDisplay = z.infer<typeof displaySchema>;
export const defaultDisplay = displaySchema.parse({});
export type Choice = { key: string; name: string };
export type Placement = Choice & { hostId: string; identity?: string; customName?: string | null };
export type SidebarProject = Choice & { placements: Placement[] };
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const compareName = (a: Choice, b: Choice) => collator.compare(a.name, b.name) || a.key.localeCompare(b.key);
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

