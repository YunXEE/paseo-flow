import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** How long a holder keeps a path once another node queues for it, in minutes. */
export const holdChoices = [15, 30, 60, 120, 240, 480, 1440] as const;

/**
 * The experimental switches of 项目设置, saved for each host. A run on several hosts follows the settings of the host
 * that started it.
 */
export const flowOptionsSchema = z.object({
  /** Agents declare the paths they will change, first come first served, and release them on delivery. */
  claims: z.boolean().default(false),
  holdMinutes: z.number().int().min(1).max(10080).default(60),
  /** LFS marks and sizes, and Git LFS locks on the LFS files a node holds. */
  lfs: z.boolean().default(false),
});
export type FlowOptions = z.infer<typeof flowOptionsSchema>;
export const defaultFlowOptions: FlowOptions = { claims: false, holdMinutes: 60, lfs: false };

export const experimentalSettings = defineSettings({ id: "experimental", scope: "host", version: 1, schema: flowOptionsSchema });
