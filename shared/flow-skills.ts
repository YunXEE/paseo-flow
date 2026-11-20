import { defineRpc } from "@getpaseo/plugin";
import type { PaseoAgentCommandsResult } from "@getpaseo/client";
import { z } from "zod";

export const workspaceSkillsRpc = defineRpc({
  name: "flow.workspace-skills",
  input: z.object({ workspaceId: z.string().min(1), provider: z.string().min(1).optional(), profileId: z.string().min(1).optional() }),
  output: z.array(z.object({ name: z.string(), description: z.string() })).nullable(),
});

export function skillsFromCommands(result: Pick<PaseoAgentCommandsResult, "commands" | "error">) {
  if (result.error) throw Error(result.error);
  return result.commands.filter(command => command.kind === "skill").map(({ name, description }) => ({ name, description }));
}
