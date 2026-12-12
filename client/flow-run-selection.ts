import { useSyncExternalStore } from "react";

// The node a run's views have selected. The graph in the middle and the Flow task beside it read and set the same one,
// so picking a node in either moves both.
const selected = new Map<string, string>();
const listeners = new Set<() => void>();
const keyOf = (host: string, run: string) => host + ":" + run;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function selectRunNode(host: string, run: string, node: string) {
  const key = keyOf(host, run);
  if (selected.get(key) === node) return;
  selected.set(key, node);
  for (const listener of listeners) listener();
}

/** The selected node of a run, falling back to `initial` until a view picks one. */
export function useRunSelection(host: string, run: string, initial: () => string | undefined) {
  const key = keyOf(host, run);
  const current = useSyncExternalStore(subscribe, () => selected.get(key), () => selected.get(key));
  return current ?? initial();
}
