import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const projectConfigSchema = z.strictObject({
  workspaces: z.array(z.string().trim().min(1)).optional(),
  aggregateCommits: z.boolean().default(false),
});

const modeSchema = z.object({
  workspaceEnabled: z.boolean(),
  repositoryEnabled: z.boolean().optional(),
  aggregateCommits: z.boolean(),
  configError: z.string().nullable(),
});
export type ProjectMode = z.infer<typeof modeSchema>;
export const nativeMode: ProjectMode = { workspaceEnabled: false, aggregateCommits: false, configError: null };
export const projectModeRpc = defineRpc({
  name: "project.mode",
  input: z.object({ cwd: z.string().min(1), workspaceId: z.string().default("") }),
  output: modeSchema,
});
