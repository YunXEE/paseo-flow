import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { drawingSchema, type Drawing } from "../shared/flow";

// Unsaved template edits stay on this device until the user saves or discards them. Every edit
// goes into a session store at once, so leaving through the sidebar or switching hosts keeps it.
// A device settings document mirrors the drafts of each host for reloads and app restarts.
export const draftLimit = 12;
const persistedBudget = 1_000_000;

const storedDraftSchema = z.object({
  host: z.string().min(1), flow: z.string().min(1), base: z.number().int().nonnegative(),
  name: z.string(), savedAt: z.number(), drawing: z.unknown(),
});
export type FlowDraft = z.infer<typeof storedDraftSchema>;
// Entries are read one by one, so a draft that another plugin version wrote never invalidates the
// document. The drawing itself is validated only when the draft is restored.
export const draftSettings = defineSettings({ id: "flow-drafts", scope: "device", version: 1,
  schema: z.object({ drafts: z.array(z.unknown()).default([]) }) });

export const draftKey = (host: string, flow: string) => JSON.stringify([host, flow]);
const newestFirst = (a: FlowDraft, b: FlowDraft) => b.savedAt - a.savedAt;

export function createDraft(host: string, drawing: Drawing, savedAt = Date.now()): FlowDraft {
  return { host, flow: drawing.id, base: drawing.revision, name: drawing.name, savedAt, drawing };
}

export function readStoredDrafts(values: readonly unknown[]): FlowDraft[] {
  return values.flatMap(value => {
    const parsed = storedDraftSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
}

/** A session edit. `draft: null` removes the stored draft of that template. */
export type DraftEntry = { host: string; flow: string; draft: FlowDraft | null };

/** Stored drafts with this session's edits applied, newest first. */
export function mergeDrafts(stored: readonly FlowDraft[], session: Iterable<DraftEntry>): FlowDraft[] {
  const merged = new Map(stored.map(draft => [draftKey(draft.host, draft.flow), draft]));
  for (const entry of session) {
    const key = draftKey(entry.host, entry.flow);
    if (entry.draft) merged.set(key, entry.draft); else merged.delete(key);
  }
  return [...merged.values()].sort(newestFirst);
}

/** Keeps the newest draft, then older ones up to the limit while the document stays small. */
export function persistableDrafts(drafts: readonly FlowDraft[], budget = persistedBudget): FlowDraft[] {
  const kept: FlowDraft[] = [];
  let size = 0;
  for (const draft of drafts.slice(0, draftLimit)) {
    size += JSON.stringify(draft).length;
    if (kept.length && size > budget) break;
    kept.push(draft);
  }
  return kept;
}

/**
 * The device document after the session edits of `host`. An installation writes only the drafts of
 * its own host and keeps every other entry as it is, so two hosts never remove each other's drafts.
 */
export function persistedDrafts(stored: readonly FlowDraft[], host: string, session: Iterable<DraftEntry>,
  budget = persistedBudget): FlowDraft[] {
  const own = mergeDrafts(stored.filter(draft => draft.host === host), [...session].filter(entry => entry.host === host));
  return [...persistableDrafts(own, budget), ...stored.filter(draft => draft.host !== host)].sort(newestFirst);
}

const signature = (drafts: readonly FlowDraft[]) =>
  drafts.map(draft => draftKey(draft.host, draft.flow) + "@" + draft.savedAt + "/" + draft.base).sort().join("\n");

/**
 * How a draft applies to the saved template. `current` continues the same revision. `stale`
 * started from an older revision; opening it replaces the newer one when saved. `unsaved`
 * has no saved template and reopens as a new one. `invalid` can no longer be read.
 */
export type DraftRestore =
  | { kind: "current"; drawing: Drawing; draft: FlowDraft; saved: Drawing }
  | { kind: "stale"; drawing: Drawing; draft: FlowDraft; saved: Drawing }
  | { kind: "unsaved"; drawing: Drawing; draft: FlowDraft }
  | { kind: "invalid"; draft: FlowDraft };

export function restoreDraft(draft: FlowDraft | undefined, saved: Drawing | undefined): DraftRestore | null {
  if (!draft) return null;
  const parsed = drawingSchema.safeParse(draft.drawing);
  if (!parsed.success || parsed.data.id !== draft.flow) return { kind: "invalid", draft };
  if (!saved) return { kind: "unsaved", draft, drawing: { ...parsed.data, revision: 0 } };
  const drawing = { ...parsed.data, revision: saved.revision };
  return { kind: draft.base === saved.revision ? "current" : "stale", draft, drawing, saved };
}

// Flow installations of all hosts share the session store, so a library on one host sees the
// edits made in another host's editor.
const storeKey = Symbol.for("paseo-flow.drafts.v1");
type DraftStore = { entries: Map<string, DraftEntry>; listeners: Set<() => void>; version: number };
const renderer = globalThis as typeof globalThis & { [storeKey]?: DraftStore };
const store = renderer[storeKey] ??= { entries: new Map(), listeners: new Set(), version: 0 };

function changed() {
  store.version++;
  for (const listener of store.listeners) listener();
}
export function subscribeDrafts(listener: () => void) {
  store.listeners.add(listener);
  return () => { store.listeners.delete(listener); };
}
export const draftsVersion = () => store.version;
export const sessionDrafts = () => store.entries.values();

export function rememberDraft(draft: FlowDraft) {
  const key = draftKey(draft.host, draft.flow);
  // A later edit always sorts after the earlier one, even within the same millisecond.
  const previous = store.entries.get(key)?.draft;
  const next = previous && draft.savedAt <= previous.savedAt ? { ...draft, savedAt: previous.savedAt + 1 } : draft;
  store.entries.set(key, { host: draft.host, flow: draft.flow, draft: next });
  changed();
}
export function forgetDraft(host: string, flow: string) {
  store.entries.set(draftKey(host, flow), { host, flow, draft: null });
  changed();
}

/** The parts of `useSettings(draftSettings)` that a write needs. */
export type DraftDocument = {
  status: "loading" | "error" | "invalid" | "ready";
  values?: { drafts: readonly unknown[] };
  revision?: string;
  save(values: { drafts: unknown[] }, revision: string): Promise<boolean>;
};

export function documentDrafts(doc: Pick<DraftDocument, "status" | "values">) {
  return doc.status === "ready" && doc.values ? readStoredDrafts(doc.values.drafts) : [];
}

/**
 * Writes the drafts of `host` to the device document. `conflict` means the write failed, usually
 * because another window wrote first; reload the document and try again. An invalid document is
 * left alone, since a newer plugin version may have written it.
 */
export async function syncDrafts(doc: DraftDocument, host: string): Promise<"unavailable" | "same" | "saved" | "conflict"> {
  if (doc.status !== "ready" || doc.revision === undefined) return "unavailable";
  const stored = documentDrafts(doc);
  // A removal is done once the document no longer has the draft. Dropping it then lets another
  // window write a new draft of the same template.
  const present = new Set(stored.map(draft => draftKey(draft.host, draft.flow)));
  for (const [key, entry] of store.entries) {
    if (entry.host === host && !entry.draft && !present.has(key)) store.entries.delete(key);
  }
  const next = persistedDrafts(stored, host, store.entries.values());
  if (signature(next) === signature(stored)) return "same";
  return await doc.save({ drafts: next }, doc.revision) ? "saved" : "conflict";
}
