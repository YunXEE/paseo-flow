const limit = 80, pauseMs = 1000, spanMs = 5000;

/**
 * Canvas undo history. Edits that share a group, such as typing into one field, form one step
 * until the user pauses, keeps typing for several seconds, or edits something else.
 */
export function createHistory<T>() {
  const past: T[] = [], future: T[] = [];
  let group: { key: string; started: number; last: number } | null = null;
  return {
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    /** Call before applying an edit, with the state it replaces. */
    record(current: T, key?: string, now = Date.now()) {
      future.length = 0;
      if (key && group?.key === key && now - group.last <= pauseMs && now - group.started <= spanMs && past.length) {
        group.last = now;
        return;
      }
      past.push(current);
      if (past.length > limit) past.shift();
      group = key ? { key, started: now, last: now } : null;
    },
    undo(current: T): T | undefined {
      group = null;
      const previous = past.pop();
      if (previous !== undefined) future.push(current);
      return previous;
    },
    redo(current: T): T | undefined {
      group = null;
      const next = future.pop();
      if (next !== undefined) past.push(current);
      return next;
    },
  };
}
