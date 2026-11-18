import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { adaptNativeSidebar, binaryLabelColor, type SidebarStat } from "./web";
import { watchNativeWorkspaceRows, type NativeWorkspaceBranch } from "./native-workspace-tree";

test("native workspace disclosures preserve their group, navigation and fold state across row replacements", async () => {
  const { document, window } = parseHTML('<html><body><main><div data-testid="sidebar-workspace-row-laptop:game" aria-label="【玩法开发】"></div><div data-testid="sidebar-workspace-row-laptop:qa" aria-label="【QA】"></div><div data-testid="sidebar-workspace-row-remote:game"></div></main></body></html>');
  let opened: NativeWorkspaceBranch[] = [];
  const stop = watchNativeWorkspaceRows("laptop", "gray", items => { opened = items; }, document, window.MutationObserver);
  const arrow = (label: string) => document.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!;
  const row = document.querySelector<HTMLElement>('[aria-label="【玩法开发】"]')!;
  let navigations = 0;
  row.onclick = () => { navigations++; };
  assert.equal(document.querySelectorAll("button").length, 2);
  arrow("展开【玩法开发】").click();
  assert.deepEqual(opened.map(item => item.id), ["game"]);
  assert.equal(arrow("收起【玩法开发】").getAttribute("aria-expanded"), "true");
  assert.equal(navigations, 0);
  row.click();
  assert.equal(navigations, 1);
  arrow("展开【QA】").click();
  const oldList = opened[0].list;
  const replacement = row.cloneNode(true) as HTMLElement;
  row.replaceWith(replacement);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(document.querySelectorAll("button").length, 2);
  assert.equal(oldList.isConnected, false);
  assert.notEqual(opened.find(item => item.id === "game")!.list, oldList);
  arrow("收起【玩法开发】").click();
  assert.deepEqual(opened.map(item => item.id), ["qa"]);
  stop();
  assert.equal(document.querySelectorAll("button,[role=group]").length, 0);
  assert.equal(row.style.getPropertyValue("margin-inline-start") || "", "");
});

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
  const stat: SidebarStat = { id: "w1", codeAdded: 7, codeDeleted: 4, binaryFiles: 7, binaryAdded: 2, binaryDeleted: 1, binaryEdited: 4, binaryBefore: 1024, binaryAfter: 2048, unpushed: 4, error: null };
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

test("status-grouped workspace rows share the host's classified counts and release their slot on teardown", () => {
  const { document, window } = parseHTML('<div data-testid="flow-workspace-changes-laptop:w1"></div><div data-testid="flow-workspace-changes-remote:w1"></div>');
  const roots = document.querySelectorAll("div");
  const visible: string[][] = [];
  const bridge = adaptNativeSidebar("web", "laptop", { foreground:"white", foregroundMuted:"gray", statusSuccess:"green", statusDanger:"red" }, ids => visible.push(ids),
    { document, Observer: window.MutationObserver } as unknown as NonNullable<Parameters<typeof adaptNativeSidebar>[4]>);
  const stat: SidebarStat = { id:"w1",codeAdded:8,codeDeleted:2,binaryFiles:0,binaryAdded:0,binaryDeleted:0,binaryEdited:0,binaryBefore:0,binaryAfter:0,unpushed:1,error:null };
  bridge.update([stat]);
  assert.deepEqual(visible,[["w1"]]);
  assert.equal(roots[0].textContent,"+8 −2");
  assert.equal(roots[1].textContent,"");
  bridge.update([{...stat,codeAdded:9}]);
  assert.equal(roots[0].textContent,"+9 −2");
  bridge.dispose();
  assert.equal(roots[0].textContent,"");
});

test("sidebar stats stay outside the native hidden base and leave room for shortcut badges and menus", () => {
  const { document, window } = parseHTML(`<html><body>
    <div data-testid="sidebar-workspace-row-host:animation">
      <div id="content"><div><div id="header">
        <div><span>【动画表演】</span></div>
        <div id="row-right"><div id="native-slot" style="min-width:18px">
          <div id="hidden-base" style="opacity:0"><div id="diff"><span>+53.3k</span><span>-7.5k</span></div></div>
          <div id="menu">...</div>
        </div></div>
      </div><div>main · Umbra</div></div><div id="shortcut">5</div></div>
    </div>
  </body></html>`);
  const bridge = adaptNativeSidebar("web", "host", { foreground: "white", foregroundMuted: "gray", statusSuccess: "green", statusDanger: "red" }, () => {},
    { document, Observer: window.MutationObserver } as unknown as NonNullable<Parameters<typeof adaptNativeSidebar>[4]>);
  const stat: SidebarStat = { id: "animation", name: "【动画表演】", codeAdded: 926, codeDeleted: 17, binaryFiles: 6, binaryAdded: 6, binaryDeleted: 0, binaryEdited: 0, binaryBefore: 0, binaryAfter: 8927296, unpushed: 3, error: null };
  bridge.update([stat]);
  const display = document.querySelector("[data-categorized-changes]")!;
  assert.equal(display.textContent, "+926 −17 B: 6");
  assert.equal(display.parentElement?.id, "row-right");
  assert.equal(display.nextElementSibling?.id, "native-slot");
  assert.equal(document.getElementById("hidden-base")?.style.opacity, "0");
  assert.equal(document.getElementById("shortcut")?.textContent, "5");
  assert.equal(document.getElementById("menu")?.textContent, "...");
  // The native base can disappear entirely while shortcut/menu presentation changes.
  document.getElementById("hidden-base")!.remove();
  bridge.update([{ ...stat, codeAdded: 927 }]);
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 1);
  assert.equal(document.querySelector("[data-categorized-changes]")?.textContent, "+927 −17 B: 6");
  bridge.dispose();
  assert.equal(document.querySelectorAll("[data-categorized-changes]").length, 0);
  assert.equal(document.getElementById("native-slot")?.parentElement?.id, "row-right");
});

test("six YAML assets render B: 6 in the player sidebar even with zero code lines", () => {
  const { document, window } = parseHTML(`<html><body><div data-testid="sidebar-workspace-row-host:player">
    <div><div><span>【玩家】</span><div id="row-right"><span>-</span></div></div><div>main · Umbra</div></div><span id="shortcut">3</span>
  </div></body></html>`);
  const bridge = adaptNativeSidebar("web", "host", { foreground: "white", foregroundMuted: "gray", statusSuccess: "green", statusDanger: "red" }, () => {},
    { document, Observer: window.MutationObserver } as unknown as NonNullable<Parameters<typeof adaptNativeSidebar>[4]>);
  bridge.update([{ id: "player", name: "【玩家】", codeAdded: 0, codeDeleted: 0, binaryFiles: 6,
    binaryAdded: 0, binaryDeleted: 0, binaryEdited: 6, binaryBefore: 1000, binaryAfter: 1500, unpushed: 1, error: null }]);
  assert.equal(document.querySelector("[data-categorized-changes]")?.textContent, "B: 6");
  assert.equal(document.querySelector("[data-categorized-changes]")?.parentElement?.id, "row-right");
  assert.equal(document.getElementById("shortcut")?.textContent, "3");
  bridge.dispose();
});
