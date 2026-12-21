/** 0.22 may decline an archive with warnings. Keep pending cleanup and never force it. */
export function requireWorkspaceArchive(result: {
  error: string | null;
  archivedAt?: string | null;
  canceled?: boolean;
  warnings?: readonly { message: string }[];
}) {
  if (result.error) throw Error(result.error);
  if (result.canceled || result.archivedAt === null || (!result.archivedAt && result.warnings?.length)) {
    throw Error(result.warnings?.map(w => w.message).join("\n") || "主机尚未确认归档，请重试");
  }
}
