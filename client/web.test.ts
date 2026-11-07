import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { adaptNativeSidebar, type SidebarStat } from "./web";

test("sidebar adapter replaces only the correct host's diff slot, preserves native nodes and restores on teardown", () => {
  const { document, window } = parseHTML(`<html><body>
    <div data-testid="sidebar-workspace-row-host:w1"><div id="native"><span>+45.5k</span><span>-7.5k</span></div></div>
    <div data-testid="sidebar-workspace-row-other:w1"><div><span>+10</span><span>-1</span></div></div>
    <div data-testid="sidebar-workspace-row-host:w2"><div><span>Ordinary text</span></div></div>
  </body></html>`);
  const colors = { foreground: "white", foregroundMuted: "gray", statusSuccess: "green", statusDanger: "red" };
  let visible: string[] = [];
  const environment = { document, Observer: window.MutationObserver } as unknown as NonNullable<Parameters<typeof adaptNativeSidebar>[4]>;
  const bridge = adaptNativeSidebar("web", "host", colors, (ids) => { visible = ids; }, environment);
  const stat: SidebarStat = { id: "w1", codeAdded: 1234, codeDeleted: 14, binaryFiles: 3, binaryBefore: 1024, binaryAfter: 2048, serializedFiles: 2, unpushed: 4, error: null };
  const native = document.getElementById("native")!, nativeHtml = native.innerHTML;
  bridge.update([stat]);
  assert.deepEqual(visible.sort(), ["w1", "w2"]);
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 1);
  assert(document.querySelector("[data-categorized-changes]")?.textContent.includes("代码 +1.2k / −14"));
  assert(document.querySelector("[data-categorized-changes]")?.textContent.includes("二进制 3 个"));
  assert.equal(native.innerHTML, nativeHtml); assert.equal(native.style.display, "none");
  bridge.update([{ ...stat, codeAdded: 22 }]);
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 1);
  assert(document.querySelector("[data-categorized-changes]")?.textContent.includes("代码 +22"));
  bridge.update([{ ...stat, error: "unavailable" }]);
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 0); assert.notEqual(native.style.display, "none");
  bridge.update([stat]); bridge.dispose();
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 0); assert.equal(native.innerHTML, nativeHtml); assert.notEqual(native.style.display, "none");
  const nativeBridge = adaptNativeSidebar("ios", "host", colors, () => { throw new Error("Native must not access the DOM"); }, environment);
  nativeBridge.update([stat]); nativeBridge.dispose();
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 0);
});
