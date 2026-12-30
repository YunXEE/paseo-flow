import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** How long a holder keeps a path once another node queues for it, in minutes. */
export const holdChoices = [15, 30, 60, 120, 240, 480, 1440] as const;

/**
 * 项目设置 is saved for each host. A run on several hosts follows the settings of the host
 * that started it.
 */
export const flowOptionsSchema = z.object({
  reviewEnabled: z.boolean().default(true),
  /** 节点复核: minutes an agent may work without the user before Flow asks it to report. */
  reviewMinutes: z.number().int().positive().default(45),
  /** Agents declare the paths they will change, first come first served, and release them on delivery. */
  claims: z.boolean().default(false),
  holdMinutes: z.number().int().min(1).max(10080).default(60),
  /** LFS marks and sizes, and Git LFS locks on the LFS files a node holds. */
  lfs: z.boolean().default(false),
  /** 领航员 watches active runs: it keeps a log, wakes sessions that stopped on a usage limit, and has a session check their direction. */
  navigator: z.boolean().default(false),
  /** Minutes between two heartbeats. */
  navigatorMinutes: z.number().int().positive().default(30),
  /** The Agent Profile whose session reports and checks direction. Without one, Flow only logs and wakes sessions. */
  navigatorProfile: z.string().max(200).default(""),
  /** Shows 领航员 in the sidebar with its own icon, an Arctic tern, instead of its project's. */
  navigatorIcon: z.boolean().default(false),
});
export type FlowOptions = z.infer<typeof flowOptionsSchema>;
export const defaultFlowOptions: FlowOptions = flowOptionsSchema.parse({});

/** The settings editor accepts decimal minutes only. Never coerce an invalid draft to a different duration. */
export function reviewMinutesValue(text: string): number | undefined {
  if (!/^\d+$/.test(text)) return;
  const value = Number(text);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export const experimentalSettings = defineSettings({ id: "experimental", scope: "host", version: 1, schema: flowOptionsSchema });
