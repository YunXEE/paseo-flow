export class AsyncCache<T> {
  private entries = new Map<string, { promise: Promise<T>; expires: number; pending: boolean }>();
  constructor(private ttlMs = 8000, private capacity = 32) {}
  get(key: string, load: () => Promise<T>, fresh = false): Promise<T> {
    const existing = this.entries.get(key);
    if (existing && (existing.pending || !fresh && existing.expires > Date.now())) return existing.promise;
    const entry: { promise: Promise<T>; expires: number; pending: boolean } = { promise: undefined!, expires: 0, pending: true };
    entry.promise = load().then((value) => { entry.pending = false; entry.expires = Date.now() + this.ttlMs; return value; }, (error) => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
      throw error;
    });
    if (this.entries.size >= this.capacity) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, entry);
    return entry.promise;
  }
}
