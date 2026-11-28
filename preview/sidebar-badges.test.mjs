import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { sidebarAgentState, sidebarFlowState } from "../client/agents.ts";
import { defaultDisplay } from "../client/sidebar-display.ts";
import { defaultSidebarStyle } from "../client/sidebar-style.ts";

// Render the same components and SVG imports as the browser preview in the Node test runner.
const previewImports = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === "react-native" ? "react-native-web" : specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith(".svg")) return next(url, context);
    return { format: "module", shortCircuit: true,
      source: "export default " + JSON.stringify(readFileSync(new URL(url), "utf8")) };
  },
});
const { SidebarAgent, SidebarFrame, SidebarGroup, SidebarWorkspace } = await import("../client/sidebar-rows.tsx");
previewImports.deregister();

const groupIcons = { attention: "CircleCheck", running: "CircleDot", needs_input: "CircleAlert", done: "CircleCheck", failed: "CircleX" };

test("workspace host badges use the host's chosen icon, then its detected machine, then Server", () => {
  const renderHost = (appearance, machineKind) => {
    const html = renderToStaticMarkup(h(SidebarFrame, {
      colors: { surface0: "#181b1a", foregroundMuted: "#999999" },
      Icon: ({ name }) => h("svg", { "data-icon": name }),
      style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [],
    }, h(SidebarWorkspace, { name: "工作区", metadata: { project: "项目", host: { label: "主机", appearance, machineKind } },
      identity: "project", status: "running", expanded: false, expandable: false })));
    const { document } = parseHTML(html);
    assert.ok(document.querySelector('[data-testid="coco-meta-Folder"] [data-icon="Folder"]'));
    return document.querySelector('[data-testid="coco-meta-Server"]');
  };
  const icons = { server:"Server", laptop:"Laptop", desktop:"Monitor", mini:"Computer", workstation:"PcCase",
    cloud:"Cloud", container:"Container", board:"Cpu", terminal:"Terminal" };
  for (const [icon, glyph] of Object.entries(icons)) {
    const badge = renderHost({ icon, badgeDisplay:"icon" }, "terminal");
    assert.equal(badge.querySelector("svg").getAttribute("data-icon"), glyph);
    assert.equal(badge.getAttribute("aria-label"), "主机");
    assert.equal(badge.textContent, "");
  }
  const auto = renderHost({ icon:"future-icon", badgeDisplay:"name" }, "laptop");
  assert.ok(auto.querySelector('[data-icon="Laptop"]'));
  assert.equal(auto.textContent, "主机");
  assert.ok(renderHost(undefined, null).querySelector('[data-icon="Server"]'));
  assert.equal(renderHost({ icon:"cloud", badgeDisplay:"hidden" }, "desktop"), null);
});

test("the sidebar header offers separate plugin settings and display preference buttons", () => {
  const { document } = parseHTML(renderToStaticMarkup(h(SidebarFrame, {
    colors: { surface0: "#181b1a", foregroundMuted: "#999999" },
    Icon: ({ name }) => h("svg", { "data-icon": name }),
    style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [], onPluginSettings() {},
  })));
  const gear = document.querySelector('[data-testid="coco-plugin-settings"]');
  assert.equal(gear.getAttribute("aria-label"), "Flow工作台插件设置");
  assert.equal(gear.querySelector("svg").getAttribute("data-icon"), "Settings");
  assert.equal(gear.nextElementSibling.getAttribute("data-testid"), "coco-display-trigger");
});

test("a completed Flow node still shows its Agent's running marker", () => {
  const activity = sidebarAgentState({ status: "running", attentionReason: null, requiresAttention: false, backgroundWork: { count: 0 } });
  const html = renderToStaticMarkup(h(SidebarFrame, {
    colors: { surface0: "#181b1a", surface2: "#888888", foregroundMuted: "#999999" },
    Icon: () => null, style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [],
  }, h(SidebarAgent, { name: "Montage Blend", tag: "Umbra结构化调整", round: 5, activity,
    flowState: sidebarFlowState({ phase: "done" }), selected: true, last: true })));
  const { document } = parseHTML(html);
  const row = document.querySelector('[data-testid="coco-agent-row"]');
  assert.equal(row.querySelector('[data-testid="coco-workspace-status-running"]').getAttribute("aria-label"), "运行中");
  assert.match(row.textContent, /Montage Blend已完成/);
});

test("a pending question marks a running Agent as needing input while its Flow node stays completed", () => {
  const activity = sidebarAgentState({ status: "running", attentionReason: null, requiresAttention: false, backgroundWork: { count: 0 } }, true);
  const html = renderToStaticMarkup(h(SidebarFrame, {
    colors: { surface0: "#181b1a", surface2: "#888888", foregroundMuted: "#999999" },
    Icon: () => null, style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [],
  }, h(SidebarAgent, { name: "规范确立与垃圾清理", tag: "Umbra结构化调整", round: 3, activity,
    flowState: sidebarFlowState({ phase: "done" }), selected: true, last: true })));
  const { document } = parseHTML(html);
  const row = document.querySelector('[data-testid="coco-agent-row"]');
  const mark = row.querySelector('[data-testid="coco-workspace-status-needs_input"] [data-testid="coco-status-dot"]');
  assert.equal(mark.getAttribute("aria-label"), "需要输入");
  assert.match(mark.getAttribute("style"), /background-color:(?:#db932e|rgba?\(219,\s*147,\s*46)/);
  assert.match(row.textContent, /规范确立与垃圾清理已完成/);
});

for (const surface0 of ["#181b1a", "#ffffff"]) {
  test("workspace avatar badges and group headings use independent glyphs on " + surface0, () => {
    const Icon = ({ name }) => h("svg", { "data-icon": name });
    const sections = Object.entries(groupIcons).map(([status]) =>
      h(SidebarGroup, { key: status, title: status, count: 1, status },
        h(SidebarWorkspace, { name: "Flow工作台开发", metadata: { project: "CoCoWorkBench" }, identity: "workbench",
          selected: true, status, expanded: false, expandable: false })));
    const html = renderToStaticMarkup(h(SidebarFrame, {
      colors: { surface0, surface2: "#888888", foregroundMuted: "#999999" },
      Icon, style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [],
    }, sections));
    const { document } = parseHTML(html);
    for (const [status, icon] of Object.entries(groupIcons)) {
      const header = document.querySelector('[aria-label="' + status + '分组"]');
      assert.equal(header.querySelector("svg")?.getAttribute("data-icon"), icon, status + " heading");
      const corner = header.parentElement.querySelector('[data-testid="coco-project-corner"]');
      assert.ok(corner.querySelector('[data-testid="coco-workspace-status-' + status + '"]'), status + " avatar badge");
      if (status === "running") continue;
      assert.equal(corner.querySelector("svg, img"), null, status + " avatar should show a dot");
      const dot = status === "done" ? "coco-idle-dot" : "coco-status-dot";
      assert.ok(corner.querySelector('[data-testid="' + dot + '"]'), status + " dot");
    }
  });
}
