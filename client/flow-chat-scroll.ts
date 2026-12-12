import { tr } from "./i18n";
export const recentChatLimit = 60;
const bottomTolerance = 2;

export function findChatReference(messages: readonly {seq:number}[], input: string) {
  const match = /^#?([0-9]+)$/.exec(input.trim());
  const seq = match ? Number(match[1]) : 0;
  if (!Number.isSafeInteger(seq) || seq < 1) return {error:tr("请输入正整数消息序号，例如 #123。")} as const;
  const index = messages.findIndex(message => message.seq === seq);
  if (index < 0) return {error:tr("本次群聊里没有 #{seq}。",{seq})} as const;
  return {seq, index} as const;
}

export class ChatScrollPosition {
  private viewport = 0;
  private content = 0;
  private offset = 0;
  private following = true;
  private readingReference = false;
  private recentStart: number | null = null;
  private beforePrepend: number | null = null;

  windowStart(count: number) {
    // Keep mounted messages in place. Replacing the first row on every arrival can make
    // the browser move the scrollbar up to anchor that row's successor.
    if (this.recentStart === null && count > 0) this.resetWindow(count);
    return this.recentStart ?? 0;
  }

  resetWindow(count: number) { this.recentStart = Math.max(0, count - recentChatLimit); }
  pauseFollowing() { this.following = false; }
  canFollow() { return this.following && this.viewport > 0 && this.content > 0; }
  viewportChanged(height: number) { this.viewport = height; return this.canFollow(); }
  contentChanged(height: number) { this.content = height; return this.canFollow(); }

  scrolled(offset: number, viewport: number, content: number) {
    const previous = this.offset;
    this.offset = Math.max(0, offset);
    if (this.readingReference || this.beforePrepend !== null || !viewport || !content) return;
    if (content - viewport - offset <= bottomTolerance) {
      this.following = true;
    } else if (this.offset < previous) {
      // Extra content can increase the distance to the bottom without the reader scrolling up.
      this.following = false;
    }
  }

  latest() {
    this.readingReference = false;
    this.following = true;
    this.beforePrepend = null;
    return this.canFollow();
  }

  readFromTop() {
    this.following = false;
    this.beforePrepend = null;
    this.offset = 0;
  }

  readFromMessage(index: number) {
    this.readFromTop();
    this.recentStart = index;
    this.readingReference = true;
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
