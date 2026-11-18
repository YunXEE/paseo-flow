/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

export interface NativeWorkspaceBranch {
  id: string;
  list: HTMLElement;
}

/** Mount beside a native row so neither the disclosure nor a child activates its workspace. */
export function watchNativeWorkspaceRows(hostId: string, muted: string, changed: (open: NativeWorkspaceBranch[]) => void,
  page: Document = document, Observer: typeof MutationObserver = MutationObserver) {
  const prefix = "sidebar-workspace-row-" + hostId + ":";
  const expanded = new Set<string>();
  const rows = new Map<HTMLElement, { branch: NativeWorkspaceBranch; refresh(): void; remove(): void }>();
  const docId = "coco-agents-" + encodeURIComponent(hostId) + "-";
  let sequence = 0;
  let reported: NativeWorkspaceBranch[] | undefined;

  function mount(row: HTMLElement, id: string) {
    const anchor = page.createElement("div");
    anchor.style.cssText = "position:relative;height:0;flex:none;align-self:stretch;z-index:1";
    const toggle = page.createElement("button");
    toggle.type = "button";
    toggle.style.cssText = "position:absolute;inset-inline-start:0;top:3px;width:24px;height:34px;padding:0;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer";
    toggle.style.color = muted;
    anchor.appendChild(toggle);
    const list = page.createElement("div");
    list.id = docId + ++sequence;
    list.style.cssText = "flex-direction:column;margin-inline-start:30px;min-width:0";
    list.setAttribute("role", "group");
    toggle.setAttribute("aria-controls", list.id);
    const branch = { id, list };
    const previousMargin = row.style.getPropertyValue("margin-inline-start");
    row.style.setProperty("margin-inline-start", "24px");
    toggle.onclick = event => {
      event.stopPropagation();
      if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
      sync();
    };
    // The native drag handle also receives bubbled pointer and keyboard events.
    for (const event of ["pointerdown", "mousedown", "keydown", "keyup"]) {
      anchor.addEventListener(event, e => e.stopPropagation());
      list.addEventListener(event, e => e.stopPropagation());
    }
    return {
      branch,
      refresh() {
        const parent = row.parentElement;
        if (!parent) return;
        if (row.previousElementSibling !== anchor) parent.insertBefore(anchor, row);
        if (row.nextElementSibling !== list) parent.insertBefore(list, row.nextSibling);
        const open = expanded.has(id), glyph = open ? "▾" : "▸";
        const name = row.getAttribute("aria-label") || row.querySelector('[dir="auto"]')?.textContent || row.textContent || id;
        const label = (open ? "收起" : "展开") + name.trim();
        if (toggle.textContent !== glyph) toggle.textContent = glyph;
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", label);
        toggle.title = label;
        list.setAttribute("aria-label", name.trim() + "的 Agent");
        list.style.display = open ? "flex" : "none";
      },
      remove() {
        anchor.remove();
        list.remove();
        if (row.style.getPropertyValue("margin-inline-start") === "24px") {
          if (previousMargin) row.style.setProperty("margin-inline-start", previousMargin);
          else row.style.removeProperty("margin-inline-start");
        }
      },
    };
  }

  function sync() {
    const present = new Set<HTMLElement>();
    const open: NativeWorkspaceBranch[] = [];
    for (const row of Array.from(page.querySelectorAll<HTMLElement>('[data-testid^="sidebar-workspace-row-"]'))) {
      const key = row.getAttribute("data-testid")!;
      if (!key.startsWith(prefix) || !row.parentElement) continue;
      const id = key.slice(prefix.length);
      present.add(row);
      let item = rows.get(row);
      if (item && item.branch.id !== id) { item.remove(); item = undefined; }
      if (!item) { item = mount(row, id); rows.set(row, item); }
      item.refresh();
      if (expanded.has(id)) open.push(item.branch);
    }
    for (const [row, item] of rows) if (!present.has(row)) { item.remove(); rows.delete(row); }
    if (!reported || open.length !== reported.length || open.some((branch, i) => reported?.[i] !== branch)) {
      reported = open;
      changed(open);
    }
  }
  // Chat streams also mutate the document. Rescan only when a native row is added or removed.
  const selector = '[data-testid^="sidebar-workspace-row-"]';
  const containsRow = (n: Node) => n.nodeType === 1 && ((n as Element).matches(selector) || (n as Element).querySelector(selector));
  const observer = new Observer(records => {
    if (records.some(record => record.type === "attributes"
      ? (record.target as Element).matches(selector) || rows.has(record.target as HTMLElement)
      : [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(containsRow))) sync();
  });
  observer.observe(page.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-testid", "aria-label"] });
  sync();
  return () => { observer.disconnect(); for (const item of rows.values()) item.remove(); };
}
