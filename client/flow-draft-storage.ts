import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useSettings } from "@getpaseo/plugin/client";
import { draftSettings, draftsVersion, mergeDrafts, readStoredDrafts, sessionDrafts, subscribeDrafts, syncDrafts } from "./flow-drafts";

/**
 * The drafts this device keeps, with this session's edits applied. `ready` turns true once the
 * device copy has been read or has failed to load; the session drafts work either way.
 */
export function useFlowDrafts(host: string) {
  const settings = useSettings(draftSettings);
  const tick = useSyncExternalStore(subscribeDrafts, draftsVersion);
  const values = settings.status === "ready" ? settings.values : undefined;
  const stored = useMemo(() => values ? readStoredDrafts(values.drafts) : [], [values]);
  const drafts = useMemo(() => mergeDrafts(stored, sessionDrafts()), [stored, tick]);
  const latest = useRef({ settings, host });
  latest.current = { settings, host };
  const writing = useRef(false), failures = useRef(0), seen = useRef(tick);
  const write = useRef(async () => {
    if (writing.current) return;
    writing.current = true;
    try {
      const { settings, host } = latest.current;
      const result = await syncDrafts(settings, host);
      // Another window may have written first. Reload, then the next pass merges again.
      if (result === "conflict") { if (++failures.current < 3) await settings.reload(); }
      else if (result !== "unavailable") failures.current = 0;
    } finally { writing.current = false; }
  }).current;
  const revision = settings.status === "ready" ? settings.revision : undefined;
  useEffect(() => {
    // A new edit gets new attempts after earlier writes failed.
    if (seen.current !== tick) { seen.current = tick; failures.current = 0; }
    if (revision === undefined || failures.current >= 3) return;
    const timer = setTimeout(() => void write(), 400);
    return () => clearTimeout(timer);
  }, [revision, tick]);
  // Leaving writes at once. The next library or editor of this host retries a lost write.
  useEffect(() => () => { void write(); }, []);
  return {
    ready: settings.status !== "loading",
    drafts,
    find: (host: string, flow: string) => drafts.find(draft => draft.host === host && draft.flow === flow),
    error: settings.status === "error" || settings.status === "invalid" ? settings.error : settings.saveError,
  };
}
