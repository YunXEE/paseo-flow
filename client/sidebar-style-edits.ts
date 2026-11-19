import type { SidebarStyle } from "./sidebar-style";

type Patch = Partial<SidebarStyle>;
interface SavedStyle {
  values: SidebarStyle;
  revision: string;
  save(values: SidebarStyle, revision: string): Promise<boolean>;
  reload(): Promise<void>;
}

// A drag can produce the next value before Paseo publishes the previous device revision.
export class SidebarStyleEdits {
  private queued: Patch | null = null;
  private writing: { patch: Patch; revision: string; saved: boolean } | null = null;
  private failedRevision: string | null = null;
  private listeners = new Set<() => void>();
  private snapshot = { patch: {} as Patch, pending: false, failed: false };

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  change(patch: Patch) {
    this.queued = { ...this.queued, ...patch };
    this.failedRevision = null;
    this.notify();
  }

  private notify() {
    this.snapshot = { patch: { ...this.writing?.patch, ...this.queued },
      pending: !!(this.queued || this.writing), failed: this.failedRevision !== null };
    for (const listener of this.listeners) listener();
  }

  async flush(settings: SavedStyle) {
    if (this.writing) {
      if (!this.writing.saved || this.writing.revision === settings.revision) return;
      this.writing = null;
      this.notify();
    }
    if (!this.queued || this.failedRevision === settings.revision) return;
    const patch = this.queued;
    this.queued = null;
    this.failedRevision = null;
    if ((Object.keys(patch) as (keyof SidebarStyle)[]).every(key => patch[key] === settings.values[key])) {
      this.notify();
      return;
    }

    const write = { patch, revision: settings.revision, saved: false };
    this.writing = write;
    if (await settings.save({ ...settings.values, ...patch }, settings.revision)) {
      write.saved = true;
      this.notify();
    } else {
      this.queued = Object.assign({}, patch, this.queued);
      this.writing = null;
      this.failedRevision = settings.revision;
      this.notify();
      await settings.reload();
    }
  }
}
