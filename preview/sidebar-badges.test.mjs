import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { sidebarFlowState } from "../client/agents.ts";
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
const { SidebarFrame, SidebarRunSection, SidebarWorkspace } = await import("../client/sidebar-rows.tsx");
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

test("the sidebar header is a plain 「Flow」 label beside the display preferences button", () => {
  const { document } = parseHTML(renderToStaticMarkup(h(SidebarFrame, {
    colors: { surface0: "#181b1a", foregroundMuted: "#999999" },
    Icon: ({ name }) => h("svg", { "data-icon": name }),
    style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [],
  })));
  const trigger = document.querySelector('[data-testid="coco-display-trigger"]');
  assert.equal(trigger.getAttribute("aria-label"), "显示偏好");
  assert.equal(trigger.querySelector("svg").getAttribute("data-icon"), "SlidersHorizontal");
  const label = trigger.previousElementSibling;
  assert.equal(label.textContent, "Flow");
  assert.notEqual(label.getAttribute("role"), "button");
});

test("a run's group shows the shared progress bar, done/total with what holds the run, and each node's Flow state", () => {
  const run = { id: "r", flow: "f", name: "FYP | Quest 3 导师试玩", status: "active", started: "2026-12-01T00:00:00Z", completed: 2, total: 8,
    decisions: 1, waiting: 1, blocked: 1, progress: { done: 2, running: 1, waiting: 1, joining: 0, blocked: 1 } };
  const group = { key: "r", title: run.name, run, finished: false, rows: [
    { key: "w", status: "needs_input", order: 0, flowState: sidebarFlowState({ phase: "waiting", waitingFor: "delivery" }) }] };
  const html = renderToStaticMarkup(h(SidebarFrame, {
    colors: { surface0: "#181b1a", surface2: "#888888", foregroundMuted: "#999999" },
    Icon: ({ name }) => h("svg", { "data-icon": name }), style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [],
  }, h(SidebarRunSection, { group, collapsed: false, more: false, onFold() {}, onMore() {},
    renderRow: row => h(SidebarWorkspace, { key: row.key, name: "迁移玩家资源分权", metadata: { project: "FYP_VR", branch: "main" }, identity: "fyp",
      status: row.status, flowState: row.flowState, selected: false, expanded: false, expandable: false }) })));
  const { document } = parseHTML(html);
  const header = document.querySelector('[aria-label="FYP | Quest 3 导师试玩分组"]');
  assert.equal(header.querySelector("svg").getAttribute("data-icon"), "ChevronDown");
  assert.ok(header.querySelector('[role="progressbar"]'));
  assert.match(header.textContent, /2\/8$/);
  // The fold chevron sits at the right end of the header, after the title and the count.
  assert.ok(header.innerHTML.indexOf("ChevronDown") > header.innerHTML.indexOf("2/8"));
  const state = document.querySelector('[data-testid="coco-flow-state"]');
  assert.equal(state.textContent, "待确认交付");
  assert.match(state.getAttribute("style"), /color:(?:#db932e|rgba?\(219,\s*147,\s*46)/);
});

for (const surface0 of ["#181b1a", "#ffffff"]) {
  test("workspace avatar badges show each status on " + surface0, () => {
    const Icon = ({ name }) => h("svg", { "data-icon": name });
    const rows = Object.keys(groupIcons).map(status => h("div", { key: status, "data-status": status },
      h(SidebarWorkspace, { name: "Flow工作台开发", metadata: { project: "CoCoWorkBench" }, identity: "workbench",
        selected: true, status, expanded: false, expandable: false })));
    const html = renderToStaticMarkup(h(SidebarFrame, {
      colors: { surface0, surface2: "#888888", foregroundMuted: "#999999" },
      Icon, style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [],
    }, rows));
    const { document } = parseHTML(html);
    // As in Paseo: an alert, a turning ring or a dot on the 16pt icon's corner, and nothing once the work is done.
    const marks = { needs_input: "needs_input", failed: "failed", attention: "success", running: "running", waiting: "running" };
    for (const status of Object.keys(groupIcons)) {
      const row = document.querySelector('[data-status="' + status + '"]');
      assert.match(row.querySelector('[data-testid="coco-project-tile"]').getAttribute("style"), /width:16px/);
      const corner = row.querySelector('[data-testid="coco-project-corner"]');
      if (!marks[status]) { assert.equal(corner, null, status + " shows no badge"); continue; }
      assert.ok(corner.querySelector('[data-testid="coco-workspace-status-' + status + '"]'), status + " avatar badge");
      assert.ok(corner.querySelector('[data-testid="flow-status-' + marks[status] + '"]'), status + " mark");
    }
  });
}
