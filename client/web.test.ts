import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { adaptNativeSidebar, binaryLabelColor, type SidebarStat } from "./web";

test("sidebar adapter replaces only the correct host's diff slot, preserves native nodes and restores on teardown", () => {
  const { document, window } = parseHTML(`<html><body>
    <div data-testid="sidebar-workspace-row-host:w1"><div id="native"><span>+45.5k</span><span>-7.5k</span></div></div>
    <div data-testid="sidebar-workspace-row-other:w1"><div><span>+10</span><span>-1</span></div></div>
    <div data-testid="sidebar-workspace-row-host:w2"><div><span>Ordinary text</span></div></div>
    <div data-testid="sidebar-workspace-row-host:w3"><div><span>【空】</span><div id="empty-slot"></div></div></div>
  </body></html>`);
  const colors = { foreground: "white", foregroundMuted: "gray", statusSuccess: "green", statusDanger: "red" };
  let visible: string[] = [];
  const environment = { document, Observer: window.MutationObserver } as unknown as NonNullable<Parameters<typeof adaptNativeSidebar>[4]>;
  const bridge = adaptNativeSidebar("web", "host", colors, (ids) => { visible = ids; }, environment);
  const stat: SidebarStat = { id: "w1", codeAdded: 7, codeDeleted: 4, binaryFiles: 7, binaryAdded: 2, binaryDeleted: 1, binaryEdited: 4, binaryBefore: 1024, binaryAfter: 2048, serializedFiles: 2, unpushed: 4, error: null };
  const native = document.getElementById("native")!, nativeHtml = native.innerHTML;
  bridge.update([stat]);
  assert.deepEqual(visible.sort(), ["w1", "w2", "w3"]);
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 1);
  const display = document.querySelector("[data-categorized-changes]")!;
  assert.equal(display.textContent, "+7 −4 B: 7");
  assert.deepEqual([...display.children].map((c) => c.textContent.trim()), ["+7", "−4", "B:", "7"]);
  assert.equal((display.children[2] as unknown as { style: { color: string; fontWeight: string } }).style.color, binaryLabelColor);
  assert.equal((display.children[2] as unknown as { style: { fontWeight: string } }).style.fontWeight, "700");
  const layout = (display as unknown as { style: { flexDirection: string; flexWrap: string; whiteSpace: string } }).style;
  assert.equal(layout.flexDirection, "row"); assert.equal(layout.flexWrap, "nowrap"); assert.equal(layout.whiteSpace, "nowrap");
  assert.equal(native.innerHTML, nativeHtml); assert.equal(native.style.display, "none");
  bridge.update([{ ...stat, codeAdded: 22 }]);
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 1);
  assert.equal(display.textContent, "+22 −4 B: 7");
  bridge.update([{ ...stat, binaryFiles: 0, binaryAdded: 0, binaryDeleted: 0, binaryEdited: 0 }]);
  assert.equal(display.textContent, "+7 −4");
  bridge.update([{ ...stat, codeAdded: 0, codeDeleted: 0, binaryFiles: 12, binaryEdited: 9 }]);
  assert.equal(display.textContent, "B: 12");
  bridge.update([{ ...stat, codeAdded: 0, codeDeleted: 0, binaryFiles: 0, binaryAdded: 0, binaryDeleted: 0, binaryEdited: 0 }]);
  assert.equal(display.textContent, "-");
  bridge.update([{ ...stat, id: "w3", name: "【空】", codeAdded: 0, codeDeleted: 0, binaryFiles: 0, binaryAdded: 0, binaryDeleted: 0, binaryEdited: 0 }]);
  assert.equal(document.getElementById("empty-slot")?.textContent, "-");
  bridge.update([{ ...stat, error: "unavailable" }]);
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 0); assert.notEqual(native.style.display, "none");
  bridge.update([stat]); bridge.dispose();
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 0); assert.equal(native.innerHTML, nativeHtml); assert.notEqual(native.style.display, "none");
  const nativeBridge = adaptNativeSidebar("ios", "host", colors, () => { throw new Error("Native must not access the DOM"); }, environment);
  nativeBridge.update([stat]); nativeBridge.dispose();
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 0);
});
