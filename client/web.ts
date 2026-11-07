// Desktop/browser presentation adapter. Native clients never touch browser globals.
// React-owned children stay intact: hide their diff container and insert a sibling, then restore on cleanup.
import { formatBytes } from "../shared/changes";

type Style = { getPropertyValue(name: string): string; setProperty(name: string, value: string): void; removeProperty(name: string): void };
type Element = { textContent: string | null; children: ArrayLike<Element>; parentElement: Element | null; style: Style;
  getAttribute(name: string): string | null; setAttribute(name: string, value: string): void;
  querySelectorAll(selector: string): ArrayLike<Element>; appendChild(child: Element): unknown; insertBefore(child: Element, before: Element | null): unknown; remove(): void };
type Doc = { body: Element; querySelectorAll(selector: string): ArrayLike<Element>; createElement(tag: string): Element };
type Observer = { observe(node: Element, options: { childList: boolean; subtree: boolean }): void; disconnect(): void };
type ObserverConstructor = new (callback: () => void) => Observer;
declare const document: Doc;
declare const MutationObserver: ObserverConstructor;
export type SidebarStat = { id: string; name?: string; codeAdded: number; codeDeleted: number; binaryFiles: number; binaryAdded: number; binaryDeleted: number; binaryEdited: number; binaryBefore: number | null; binaryAfter: number | null; serializedFiles: number; unpushed: number; error: string | null };
export type SidebarColors = { foreground: string; foregroundMuted: string; statusSuccess: string; statusDanger: string };
export type SidebarBridge = { update(items: SidebarStat[]): void; dispose(): void };
const attribute = "data-categorized-changes";
// Explicit user-selected colors; addition/deletion reuse the native status colors.
export const binaryLabelColor = "#C4B5FD";
function count(n: number): string { return n < 1000 ? String(n) : `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`; }
function originalDiff(row: Element): Element | null {
  for (const child of Array.from(row.querySelectorAll("*"))) {
    if (child.children.length || !/^\+\s*\d[\d.,]*[kmb]?$/i.test(child.textContent?.trim() ?? "")) continue;
    const parent = child.parentElement;
    if (parent && !parent.getAttribute(attribute) && Array.from(parent.children).some((sibling) => /^[-−]\s*\d[\d.,]*[kmb]?$/i.test(sibling.textContent?.trim() ?? ""))) return parent;
  }
  return null;
}
function titleTrailingSlot(row: Element, name?: string): Element | null {
  if (!name) return null;
  for (const text of Array.from(row.querySelectorAll("*"))) {
    if (text.textContent?.trim() !== name.trim() || Array.from(text.children).some((child) => child.textContent?.trim() === name.trim())) continue;
    // Text may contain nested spans. The title row's second child is rowRight,
    // outside the native trailing base that fades out for shortcut hints/menus.
    for (let title = text; title.parentElement && title.parentElement !== row; title = title.parentElement) {
      const header = title.parentElement;
      if (header.children.length === 2 && header.children[0] === title) return header.children[1];
      if (header.textContent?.trim() !== name.trim()) break;
    }
  }
  return null;
}
export function adaptNativeSidebar(platform: string, hostId: string, colors: SidebarColors, onVisible: (ids: string[]) => void,
  environment?: { document: Doc; Observer: ObserverConstructor }): SidebarBridge {
  const noop: SidebarBridge = { update() {}, dispose() {} };
  if (platform !== "web") return noop;
  const doc = environment?.document ?? (typeof document === "undefined" ? null : document);
  const ObserverType = environment?.Observer ?? (typeof MutationObserver === "undefined" ? null : MutationObserver);
  if (!doc || !ObserverType) return noop;
  let values = new Map<string, SidebarStat>(), timer: ReturnType<typeof setTimeout> | null = null, disposed = false, visibleKey = "";
  const applied = new Map<Element, { original: Element | null; parent: Element; replacement: Element; display: string; fingerprint: string }>();
  const restore = (row: Element) => {
    const previous = applied.get(row); if (!previous) return;
    if (previous.original) { if (previous.display) previous.original.style.setProperty("display", previous.display); else previous.original.style.removeProperty("display"); }
    previous.replacement.remove(); applied.delete(row);
  };
  function render() {
    if (disposed || !doc) return;
    const prefix = `sidebar-workspace-row-${hostId}:`, visible = new Set<string>(), connected = new Set<Element>();
    for (const row of Array.from(doc.querySelectorAll('[data-testid^="sidebar-workspace-row-"]'))) {
      const testId = row.getAttribute("data-testid") ?? "";
      if (!testId.startsWith(prefix)) continue;
      connected.add(row);
      const id = testId.slice(prefix.length); visible.add(id);
      const value = values.get(id), original = originalDiff(row);
      const parent = titleTrailingSlot(row, value?.name) ?? original?.parentElement;
      if (!value || value.error || !parent) { restore(row); continue; }
      let entry = applied.get(row);
      if (entry && (entry.original !== original || entry.parent !== parent)) { restore(row); entry = undefined; }
      if (!entry) {
        const replacement = doc.createElement("div"); replacement.setAttribute(attribute, id);
        for (const [key, val] of Object.entries({ display: "inline-flex", "flex-direction": "row", "flex-wrap": "nowrap", "align-items": "center", gap: "3px", "flex-shrink": "0", "font-size": "11px", "line-height": "20px", height: "20px", "white-space": "nowrap", color: colors.foregroundMuted })) replacement.style.setProperty(key, val);
        entry = { original, parent, replacement, display: original?.style.getPropertyValue("display") ?? "", fingerprint: "" };
        // Leave the native trailing action slot at the right edge for its
        // shortcut badge and menu. Never inherit its hidden-base opacity.
        parent.insertBefore(replacement, parent.children[0] ?? null); applied.set(row, entry);
      }
      const fingerprint = JSON.stringify(value);
      if (fingerprint !== entry.fingerprint) {
        for (const child of Array.from(entry.replacement.children)) child.remove();
        const tokens: Array<{ text: string; color: string; bold?: boolean }> = [];
        if (value.codeAdded || value.codeDeleted) tokens.push(
          { text: `+${count(value.codeAdded)}`, color: colors.statusSuccess },
          { text: `−${count(value.codeDeleted)}`, color: colors.statusDanger });
        if (value.binaryFiles) tokens.push({ text: "B:", color: binaryLabelColor, bold: true }, { text: String(value.binaryFiles), color: colors.foregroundMuted });
        if (!tokens.length) tokens.push({ text: "-", color: colors.foregroundMuted });
        tokens.forEach((token, index) => {
          const span = doc.createElement("span"); span.textContent = `${index ? " " : ""}${token.text}`;
          span.style.setProperty("color", token.color); if (token.bold) span.style.setProperty("font-weight", "700");
          entry!.replacement.appendChild(span);
        });
        entry.replacement.setAttribute("title", `未提交修改 + 已提交未 Push 的净变化\n代码 +${value.codeAdded} / -${value.codeDeleted} 行\n二进制 ${value.binaryFiles} 个：${formatBytes(value.binaryBefore)} → ${formatBytes(value.binaryAfter)}\nUnity 序列化资产 ${value.serializedFiles} 个\n未 Push 提交 ${value.unpushed} 个\n具体文件增删改请查看分类更改面板`);
        entry.fingerprint = fingerprint;
      }
      if (original && original.style.getPropertyValue("display") !== "none") original.style.setProperty("display", "none");
    }
    for (const row of applied.keys()) if (!connected.has(row)) restore(row);
    const key = [...visible].sort().join("\0");
    if (key !== visibleKey) { visibleKey = key; onVisible([...visible]); }
  }
  const observer = new ObserverType(() => { if (!timer && !disposed) timer = setTimeout(() => { timer = null; render(); }, 120); });
  observer.observe(doc.body, { childList: true, subtree: true }); render();
  return {
    update(items) { values = new Map(items.map((item) => [item.id, item])); render(); },
    dispose() { disposed = true; observer.disconnect(); if (timer) clearTimeout(timer); for (const row of [...applied.keys()]) restore(row); },
  };
}
