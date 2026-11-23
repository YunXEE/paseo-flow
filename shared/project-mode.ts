import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const projectConfigSchema = z.strictObject({
  workspaces: z.array(z.string().trim().min(1)).optional(),
  aggregateCommits: z.boolean().default(false),
});

export const projectPreferenceSchema = z.enum(["native", "coco", "categorized"]);
export type ProjectPreference = z.infer<typeof projectPreferenceSchema>;
export const projectSettings = defineSettings({
  id: "projects", scope: "host", version: 1,
  schema: z.object({ projects: z.record(z.string().min(1), projectPreferenceSchema).default({}) }),
});
export const projectSettingsCatalogRpc = defineRpc({
  name: "project.settings.catalog",
  input: z.object({}),
  output: z.array(z.object({
    id: z.string(), name: z.string(), root: z.string(), git: z.boolean(),
    legacy: projectPreferenceSchema.nullable(), error: z.string().nullable(),
  })),
});
export const projectSettingsChanged = defineSubscription({
  name: "project.settings.changed", input: z.object({}), event: z.object({ revision: z.string() }),
});

const modeSchema = z.object({
  workspaceEnabled: z.boolean(),
  repositoryEnabled: z.boolean().optional(),
  preference: projectPreferenceSchema.optional(),
  aggregateCommits: z.boolean(),
  configError: z.string().nullable(),
});
export type ProjectMode = z.infer<typeof modeSchema>;
export const nativeMode: ProjectMode = { workspaceEnabled: false, aggregateCommits: false, configError: null };
export function projectModeFromPreference(preference: ProjectPreference, flowWorkspace = false, configError: string | null = null): ProjectMode {
  if (preference === "native") return { ...nativeMode, workspaceEnabled: flowWorkspace, configError };
  return { workspaceEnabled: true, repositoryEnabled: true, aggregateCommits: preference === "categorized", configError };
}
export const projectModeRpc = defineRpc({
  name: "project.mode",
  input: z.object({ cwd: z.string().min(1), workspaceId: z.string().default("") }),
  output: modeSchema,
});
