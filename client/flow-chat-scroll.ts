export const recentChatLimit = 60;
const bottomTolerance = 2;

export class ChatScrollPosition {
  private viewport = 0;
  private content = 0;
  private offset = 0;
  private following = true;
  private recentStart: number | null = null;
  private beforePrepend: number | null = null;

  windowStart(count: number) {
    // Keep mounted messages in place. Replacing the first row on every arrival can make
    // the browser move the scrollbar up to anchor that row's successor.
    if (this.recentStart === null && count > 0) this.resetWindow(count);
    return this.recentStart ?? 0;
  }

  resetWindow(count: number) { this.recentStart = Math.max(0, count - recentChatLimit); }
  canFollow() { return this.following && this.viewport > 0 && this.content > 0; }
  viewportChanged(height: number) { this.viewport = height; return this.canFollow(); }
  contentChanged(height: number) { this.content = height; return this.canFollow(); }

  scrolled(offset: number, viewport: number, content: number) {
    const previous = this.offset;
    this.offset = Math.max(0, offset);
    if (this.beforePrepend !== null || !viewport || !content) return;
    if (content - viewport - offset <= bottomTolerance) {
      this.following = true;
    } else if (this.offset < previous) {
      // Extra content can increase the distance to the bottom without the reader scrolling up.
      this.following = false;
    }
  }

  latest() {
    this.following = true;
    this.beforePrepend = null;
    return this.canFollow();
  }

  readFromTop() {
    this.following = false;
    this.beforePrepend = null;
    this.offset = 0;
  }

  beginPrepend() {
    this.following = false;
    this.beforePrepend = this.offset;
  }

  prepended(height: number) {
    if (this.beforePrepend === null) return;
    const offset = this.beforePrepend + height;
    this.beforePrepend = null;
    this.offset = offset;
    return offset;
  }
}
