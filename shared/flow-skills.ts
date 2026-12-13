import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const workspaceSkillsRpc = defineRpc({
  name: "flow.workspace-skills",
  input: z.object({ workspaceId: z.string().min(1), provider: z.string().min(1).optional(), profileId: z.string().min(1).optional() }),
  output: z.array(z.object({ name: z.string(), description: z.string() })).nullable(),
});

/** The part of an agent's command list Flow reads: its skills, or the error its provider reported instead. */
type CommandList = { commands: readonly { kind?: string; name: string; description: string }[]; error?: string | null };
export function skillsFromCommands(result: CommandList) {
  if (result.error) throw Error(result.error);
  return result.commands.filter(command => command.kind === "skill").map(({ name, description }) => ({ name, description }));
}
