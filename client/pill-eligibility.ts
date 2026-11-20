type Target = { id: string; cwd: string; workspaceId?: string | null };

export function gitPillTargets(probe: (cwd: string, workspaceId: string) => Promise<boolean>, show: (t: Target) => void, hide: (id: string) => void) {
  const targets = new Map<string, Target>();
  const queries = new Map<string, Promise<boolean>>();
  let stopped = false;
  function check(t: Target, refresh = false) {
    if (!t.workspaceId || !t.cwd) { remove(t.id); return; }
    const before = targets.get(t.id);
    const key = JSON.stringify([t.cwd, t.workspaceId]);
    const same = before?.cwd === t.cwd && before.workspaceId === t.workspaceId;
    if (same && !refresh) return;
    if (before && !same) hide(t.id);
    // Directory notifications carry the complete Agent snapshot. Only these
    // three fields determine eligibility or belong in this long-lived index.
    const target = same ? before : { id: t.id, cwd: t.cwd, workspaceId: t.workspaceId };
    targets.set(t.id, target);
    let request = queries.get(key);
    if (!request) {
      request = probe(t.cwd, t.workspaceId).catch(() => false);
      queries.set(key, request);
    }
    void request.then(enabled => {
      if (stopped || targets.get(target.id) !== target || queries.get(key) !== request) return;
      if (enabled) show(target); else hide(target.id);
    });
  }
  function remove(id: string) { targets.delete(id); hide(id); }
  function refresh() { queries.clear(); for (const t of targets.values()) check(t, true); }
  return { check, remove, refresh, dispose() { stopped = true; targets.clear(); queries.clear(); } };
}
