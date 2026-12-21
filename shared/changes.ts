import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** How long the daemon shares one Git reading of a workspace. */
export const gitSnapshotCacheMs = 8000;

const id = z.string().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/);
const nodeRef = { run: id, node: id };

/** A file as 节点更改 lists it. Text files count lines; LFS files report their size before and after. */
export const changedFileSchema = z.object({
  path: z.string(), oldPath: z.string().nullable(),
  status: z.enum(["added", "modified", "deleted", "renamed", "conflict", "typechanged"]),
  added: z.number().nullable(), deleted: z.number().nullable(),
  lfs: z.boolean(), beforeBytes: z.number().nullable(), afterBytes: z.number().nullable(),
});
export type ChangedFile = z.infer<typeof changedFileSchema>;

export const declaredPathSchema = z.object({
  path: z.string(), status: z.enum(["held", "queued", "revoked", "pending"]),
  /** When the node got the path, or started waiting for it. */
  since: z.string().optional(),
  holder: z.object({ name: z.string(), host: z.string().optional(), elsewhere: z.boolean() }).optional(),
  position: z.number().int().positive().optional(),
  directory: z.boolean(), lfs: z.boolean(), locked: z.boolean(),
});
export type DeclaredPath = z.infer<typeof declaredPathSchema>;

export const commitRowSchema = z.object({ hash: z.string(), title: z.string(), date: z.string(), missing: z.boolean() });
export const nodeChangesSchema = z.object({
  claims: z.boolean(), lfs: z.boolean(), holdMinutes: z.number(),
  root: z.string().nullable(), branch: z.string().nullable(),
  declared: z.array(declaredPathSchema), lfsError: z.string().nullable(),
  uncommitted: z.array(changedFileSchema),
  /** The commits each delivery declared, newest delivery first. `pending` is a delivery that waits for acceptance. */
  rounds: z.array(z.object({ visit: z.number().int(), pending: z.boolean(), commits: z.array(commitRowSchema) })),
  error: z.string().nullable(),
});
export type NodeChanges = z.infer<typeof nodeChangesSchema>;

/** 节点更改 of one node, read on the host that runs it. */
export const nodeChangesRpc = defineRpc({ name: "flow.node-changes", input: z.object(nodeRef).strict(), output: nodeChangesSchema });
export const commitFilesRpc = defineRpc({ name: "flow.commit-files", input: z.object({ ...nodeRef, hash: z.string().regex(/^[0-9a-f]{40,64}$/) }).strict(),
  output: z.object({ files: z.array(changedFileSchema), truncated: z.boolean() }) });
export const fileDetailSchema = z.object({ text: z.string().nullable(), truncated: z.boolean(), lfs: z.boolean(),
  history: z.array(z.object({ hash: z.string(), title: z.string(), date: z.string(), revision: z.number() })), total: z.number() });
export type FileDetail = z.infer<typeof fileDetailSchema>;
/** A file's text diff in a delivered commit, or against HEAD when `commit` is null; and its version history. */
export const fileDetailRpc = defineRpc({ name: "flow.file-detail",
  input: z.object({ ...nodeRef, path: z.string().min(1).max(1024), commit: z.string().regex(/^[0-9a-f]{40,64}$/).nullable() }).strict(),
  output: fileDetailSchema });

const workspaceRef = { workspaceId: z.string().min(1).max(160) };
/** Changed files and lines, split by whether Git LFS manages the file. A binary outside LFS is an ordinary Git file. */
export const changesSummarySchema = z.object({
  git: z.object({ added: z.number(), deleted: z.number(), files: z.object({ added: z.number(), deleted: z.number(), edited: z.number() }) }),
  lfs: z.object({ files: z.number(), bytes: z.number().nullable() }),
});
export type ChangesSummary = z.infer<typeof changesSummarySchema>;
/**
 * What a workspace changed since the base Paseo counts its lines from, untracked files included: Git and LFS
 * apart, for the sidebar, the LFS pill and Flow 更改. `upstream` names the ref compared with. A node's 更改 tab counts
 * its own deliveries instead. `enabled` follows 「Git LFS 支持」 on its host.
 */
export const changesSummaryRpc = defineRpc({ name: "flow.changes-summary", input: z.object(workspaceRef).strict(),
  output: changesSummarySchema.extend({ enabled: z.boolean() }) });
/** The files behind that summary, for Flow 更改. */
export const workspaceChangesRpc = defineRpc({ name: "flow.workspace-changes", input: z.object(workspaceRef).strict(),
  output: z.object({ branch: z.string().nullable(), upstream: z.string().nullable(), git: z.array(changedFileSchema), lfs: z.array(changedFileSchema),
    total: z.number(), truncated: z.boolean() }) });
/** One of those files: its diff against the same base, and its version history. */
export const workspaceFileDetailRpc = defineRpc({ name: "flow.workspace-file-detail",
  input: z.object({ ...workspaceRef, path: z.string().min(1).max(1024) }).strict(), output: fileDetailSchema });

export function formatBytes(value: number | null): string {
  if (value === null) return "未知";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let amount = Math.abs(value), i = 0;
  while (amount >= 1024 && i < units.length - 1) { amount /= 1024; i++; }
  return `${value < 0 ? "−" : ""}${amount.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
/** A size change with its sign: "+0.1 MiB", "−2 KiB". */
export function formatByteChange(value: number | null): string {
  if (value === null) return "未知";
  return (value > 0 ? "+" : "") + formatBytes(value);
}
