import type { PaseoApi } from "@getpaseo/client";
import type { Turn, TurnsResult } from "../../shared/board";

function preview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 140);
}

export async function readTurns(
  paseo: PaseoApi,
  agentIds: string[],
  limit: number,
): Promise<TurnsResult> {
  const turns: Record<string, Turn[]> = {};
  const errors: Record<string, string> = {};

  for (let index = 0; index < agentIds.length; index += 4) {
    const batch = agentIds.slice(index, index + 4);
    await Promise.all(
      batch.map(async (agentId) => {
        try {
          const page = await paseo.agents.ref(agentId).timeline.refetch({
            limit,
            projection: "projected",
          });
          turns[agentId] = page.entries
            .flatMap((entry): Turn[] => {
              if (entry.item.type === "user_message") {
                return [
                  {
                    at: entry.timestamp,
                    role: "user" as const,
                    preview: preview(entry.item.text),
                  },
                ];
              }
              if (entry.item.type === "assistant_message") {
                return [
                  {
                    at: entry.timestamp,
                    role: "assistant" as const,
                    preview: preview(entry.item.text),
                  },
                ];
              }
              return [];
            })
            .sort((a, b) => a.at.localeCompare(b.at));
        } catch (error) {
          errors[agentId] = error instanceof Error ? error.message : String(error);
        }
      }),
    );
  }

  return { turns, errors };
}
