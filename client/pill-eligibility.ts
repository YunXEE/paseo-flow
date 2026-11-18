type Target = { id: string; cwd: string; workspaceId?: string | null };

export function gitPillTargets(probe: (cwd: string, workspaceId: string) => Promise<boolean>, show: (t: Target) => void, hide: (id: string) => void) {
  const targets = new Map<string, Target>();
  const queries = new Map<string, Promise<boolean>>();
  let stopped = false;
  function check(t: Target) {
    if (!t.workspaceId || !t.cwd) { remove(t.id); return; }
    const before = targets.get(t.id);
    if (before && (before.cwd !== t.cwd || before.workspaceId !== t.workspaceId)) hide(t.id);
    targets.set(t.id, t);
    const key = JSON.stringify([t.cwd, t.workspaceId]);
    let request = queries.get(key);
    if (!request) {
      request = probe(t.cwd, t.workspaceId).catch(() => false);
      queries.set(key, request);
    }
    void request.then(enabled => {
      if (stopped || targets.get(t.id) !== t || queries.get(key) !== request) return;
      if (enabled) show(t); else hide(t.id);
    });
  }
  function remove(id: string) { targets.delete(id); hide(id); }
  function refresh() { queries.clear(); for (const t of targets.values()) check(t); }
  return { check, remove, refresh, dispose() { stopped = true; targets.clear(); queries.clear(); } };
}
