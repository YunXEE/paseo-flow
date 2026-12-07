import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const gitSnapshotCacheMs=8000;
export const categorySchema = z.enum(["code", "binary"]);
// Migrate saved filters from the earlier seven-category view. Outputs expose only two review types.
export const categoryFilterSchema = z.preprocess((value) => value === "serialized" ? "binary" :
  ["meta", "config", "docs", "other"].includes(value as string) ? "code" : value, categorySchema.nullable());
export type Category = z.infer<typeof categorySchema>;
export const categoryLabels: Record<Category, string> = {
  code: "代码", binary: "二进制",
};
export const requestSchema = z.object({
  cwd: z.string().min(1), scope: z.enum(["agent", "workspace", "repository"]),
  workspaceId: z.string().default(""), workspaceName: z.string().default(""), agentTitle: z.string().default(""),
  agentId: z.string().min(1).max(160).optional(),
  mode: z.enum(["working", "commit", "pending"]).default("working"), commit: z.string().nullable().default(null), fresh: z.boolean().default(false),
  pinned: z.boolean().optional(), includeUnchanged: z.boolean().default(false), search: z.string().max(500).default(""),
  lfsOnly: z.boolean().default(false),
  summaryOnly: z.boolean().optional(),
  category: categoryFilterSchema.default(null), offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(60),
});
export type ChangesRequest = z.infer<typeof requestSchema>;
export const commitSchema = z.object({ hash: z.string(), date: z.string(), title: z.string() });
export type Commit = z.infer<typeof commitSchema>;
export const fileSchema = z.object({
  path: z.string(), oldPath: z.string().nullable(), category: categorySchema,
  status: z.enum(["added", "modified", "deleted", "renamed", "unchanged", "conflict", "typechanged"]),
  workingChanged: z.boolean(), staged: z.boolean(), untracked: z.boolean(),
  added: z.number().nullable(), deleted: z.number().nullable(),
  beforeBytes: z.number().nullable(), afterBytes: z.number().nullable(), lfs: z.boolean(),
  revisions: z.number(), historyPath: z.string(),
});
export type ChangedFile = z.infer<typeof fileSchema>;
export const summarySchema = z.object({ category: categorySchema, files: z.number(), changed: z.number(), added: z.number(), deleted: z.number(),
  addedFiles: z.number(), deletedFiles: z.number(), editedFiles: z.number(),
  beforeBytes: z.number().nullable(), afterBytes: z.number().nullable(), measuredFiles: z.number() });
export const snapshotSchema = z.object({
  root: z.string(), branch: z.string(), head: z.string(), sampledAt: z.string(),
  tag: z.string().nullable(), commits: z.array(commitSchema), missingTitles: z.array(z.string()),
  unpushedCount: z.number(), workspaceUnpushedCount: z.number().nullable(), repositoryUnpushedCount: z.number(), pushBase: z.string().nullable(),
  selectedCommit: commitSchema.nullable(), baseline: z.string(), baseRef: z.string(), summaries: z.array(summarySchema),
  lfsSummary: summarySchema.nullable(),
  files: z.array(fileSchema), totalFiles: z.number(), offset: z.number(), hasMore: z.boolean(),
  shallow: z.boolean(), notices: z.array(z.string()), taskName: z.string().optional(),
});
export type Snapshot = z.infer<typeof snapshotSchema>;
export const changesRpc = defineRpc({ name: "changes.snapshot", input: requestSchema, output: snapshotSchema });
export const gitAvailableRpc=defineRpc({name:"changes.available",input:z.object({cwd:z.string().min(1)}),output:z.boolean()});
export const sidebarRpc = defineRpc({ name: "changes.sidebar", input: z.object({ items: z.array(z.object({ id: z.string(), name: z.string(), cwd: z.string() })).max(60) }),
  output: z.object({ items: z.array(z.object({ id: z.string(), codeAdded: z.number(), codeDeleted: z.number(), binaryFiles: z.number(), binaryAdded: z.number(), binaryDeleted: z.number(), binaryEdited: z.number(), binaryBefore: z.number().nullable(), binaryAfter: z.number().nullable(), unpushed: z.number(), error: z.string().nullable() })), sampledAt: z.string() }) });
export const historyRpc = defineRpc({ name: "changes.history", input: z.object({ cwd: z.string(), workspaceId: z.string().default(""), path: z.string(), ref: z.string().default("HEAD") }),
  output: z.object({ revisions: z.array(commitSchema.extend({ revision: z.number() })), total: z.number(), shallow: z.boolean() }) });
export const diffRpc = defineRpc({ name: "changes.diff", input: z.object({ cwd: z.string(), workspaceId: z.string().default(""), path: z.string(), commit: z.string().nullable().default(null), base: z.string().nullable().default(null) }),
  output: z.object({ text: z.string(), truncated: z.boolean() }) });

export function extractTag(value: string): string | null { return value.match(/【[^】\r\n]+】/)?.[0] ?? null; }
export function agentCommitTitles(value: string): string[] {
  return [...new Set(value.split(/\s+\+\s+(?=【[^】]+】\s*[a-z]+:)/).map((s) => s.trim()).filter(Boolean))];
}
export function formatBytes(value: number | null): string {
  if (value === null) return "未知";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let amount = Math.abs(value), i = 0;
  while (amount >= 1024 && i < units.length - 1) { amount /= 1024; i++; }
  return `${value < 0 ? "−" : ""}${amount.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
