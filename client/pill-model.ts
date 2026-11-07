import { agentCommitTitles, type Snapshot } from "../shared/changes";

export type PillToken = { text: string; tone: "added" | "deleted" | "binary" | "muted"; bold?: boolean };
export function compactCount(n: number): string { return n < 1000 ? String(n) : `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`; }
export function agentPillTokens(data: Pick<Snapshot, "summaries" | "unpushedCount">): PillToken[] {
  const code = data.summaries.find((s) => s.category === "code"), binary = data.summaries.find((s) => s.category === "binary");
  const tokens: PillToken[] = [];
  if (code && (code.added || code.deleted)) tokens.push({ text: `+${compactCount(code.added)}`, tone: "added" }, { text: `−${compactCount(code.deleted)}`, tone: "deleted" });
  if (binary?.changed) tokens.push({ text: "B:", tone: "binary", bold: true }, { text: String(binary.changed), tone: "binary" });
  if (!tokens.length) tokens.push({ text: "-", tone: "muted" });
  tokens.push({ text: "·", tone: "muted" }, { text: `${data.unpushedCount} Commit`, tone: "muted" });
  return tokens;
}
export function agentPillLabel(tokens: PillToken[]): string { return tokens.map((token) => token.text).join(" "); }
export function agentCommitLines(title: string): string { return agentCommitTitles(title).join("\n"); }
