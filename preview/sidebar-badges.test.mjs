import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createEntityRefs, PluginClientStateProvider } from "@getpaseo/plugin/client/host";
import { badgesRpc, listFlows } from "../shared/flow.ts";
import { sidebarFlowState } from "../client/agents.ts";
import { defaultDisplay } from "../client/sidebar-display.ts";
import { defaultSidebarStyle } from "../client/sidebar-style.ts";

// Render the same components and SVG imports as the browser preview in the Node test runner.
const previewLoader = {
  resolve(specifier, context, next) {
    return next(specifier === "react-native" ? "react-native-web" : specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith(".svg")) return next(url, context);
    return { format: "module", shortCircuit: true,
      source: "export default " + JSON.stringify(readFileSync(new URL(url), "utf8")) };
  },
};
const previewImports = registerHooks(previewLoader);
const { SidebarFrame, SidebarRunSection, SidebarWorkspace } = await import("../client/sidebar-rows.tsx");
previewImports.deregister();

const groupIcons = { attention: "CircleCheck", running: "CircleDot", needs_input: "CircleAlert", done: "CircleCheck", failed: "CircleX" };

// The app supplies these SDK bindings at load time. Keep the SDK's real workspace selectors.
export { useAgents, useProjects, useRpc, useWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
export const Icon = () => null, ProjectIcon = Icon, Modal = Icon, TextInput = Icon, SettingsCard = Icon,
  SettingsInput = Icon, ComposerPill = Icon, copyText = async () => {}, useToast = () => ({});
const host = { serverId: "preview", label: "Preview", status: "online" };
export const useHosts = () => [host];
export const useSettings = ({ schema }) => ({ status: "ready", values: schema.parse({}) });
export function getPaseoClient() {
  const subscription = { ready: Promise.resolve(), subscribe() {}, async release() {} };
  return { observeEvents: () => subscription, projects: { list: async () => ({ projects: [] }) },
    workspaces: { subscribe: () => () => {}, list: async () => ({ entries: [], pageInfo: {}, subscription }) } };
}

// FlowSidebar joins the workspace title and the badge before it renders SidebarWorkspace.
async function sidebarTitle(t, title, badge) {
  const imports = registerHooks({ ...previewLoader, resolve(specifier, context, next) {
    if (specifier === "@getpaseo/plugin/client" || specifier === "@getpaseo/plugin/client/ui")
      return { url: import.meta.url, shortCircuit: true };
    return previewLoader.resolve(specifier, context, next);
  } });
  const { FlowSidebar } = await import("../client/flow-sidebar.tsx").finally(() => imports.deregister());
  const refs = createEntityRefs(), ref = refs.workspace(host.serverId, "w"), project = refs.project(host.serverId, "p");
  const workspace = { ref, id: ref.id, hostId: ref.hostId, project, projectId: project.id, projectKind: "non_git",
    projectDisplayName: "Preview", indicator: "running", name: "workspace", title };
  const source = { subscribe: () => () => {}, getWorkspace: key => key === ref ? workspace : null,
    getSnapshot: () => ({ workspaces: [workspace], agents: [], projects: [], terminals: [] }) };
  const badges = badgesRpc.output.parse(badge ? [{ ...badge, workspace: ref.id, agent: "a", run: "r",
    round: 1, phase: "running", action: "" }] : []);
  const client = { paseo: { hosts: { list: async () => ({ self: host }) } }, rpc: async method => {
    if (method === badgesRpc) return badges;
    assert.equal(method, listFlows);
    return { drawings: [], runs: [] };
  } };
  const { window } = parseHTML("<html><body><main></main></body></html>");
  const previous = globalThis.window;
  globalThis.window = window;
  const cache = new QueryClient(), root = createRoot(window.document.querySelector("main"));
  t.after(() => {
    root.unmount();
    cache.clear();
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  root.render(h(QueryClientProvider, { client: cache }, h(PluginClientStateProvider, { source },
    h(FlowSidebar, { client, active: { workspace: null, agent: null }, layout: { compact: true },
      theme: { colors: { surface0: "#181b1a", surface2: "#888888", foregroundMuted: "#999999" } } }))));
  const rowTitle = () => window.document.querySelector('[data-testid="coco-workspace-title"]');
  await t.waitFor(() => {
    assert.ok(rowTitle());
    assert.equal(window.document.querySelectorAll('[data-testid="coco-flow-state"]').length, badges.length);
  });
  return rowTitle().textContent;
}

const local = { tag: "示例", node: "07 坐火交互\n核对进入与中断", ownWorkspace: true };
const remote = { tag: "示例", node: "远端核对\r\n检查报告", originHost: "origin" };
const legacyTitle = "示例 · 07 坐火交互\n核对进入与中断";
for (const [label, badge, title, expected] of [
  ["旧本地自动标题只显示节点首行", local, legacyTitle, "07 坐火交互"],
  ["旧远端自动标题只显示节点首行", remote, remote.node, "远端核对"],
  ["同前缀的手动名称保持原样", local, "示例 · 07 坐火交互（复核）", "示例 · 07 坐火交互（复核）"],
  ["普通手动名称保持原样", local, "手动名称", "手动名称"],
  ["没有 Flow 徽标时不按旧格式截断", undefined, legacyTitle, legacyTitle],
]) {
  test("工作区标题 · " + label, async t => {
    assert.equal(await sidebarTitle(t, title, badge), expected);
  });
}

test("a workspace host badge names the host beside the Server icon", () => {
  const html = renderToStaticMarkup(h(SidebarFrame, {
    colors: { surface0: "#181b1a", foregroundMuted: "#999999" },
    Icon: ({ name }) => h("svg", { "data-icon": name }),
    style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [],
  }, h(SidebarWorkspace, { name: "工作区", metadata: { project: "项目", host: { label: "主机" } },
    identity: "project", status: "running", expanded: false, expandable: false })));
  const { document } = parseHTML(html);
  const badge = document.querySelector('[data-testid="coco-meta-Server"]');
  assert.ok(badge.querySelector('[data-icon="Server"]'));
  assert.equal(badge.textContent, "主机");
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
  const run = { id: "r", flow: "f", name: "Atlas | 头显试玩评审", status: "active", started: "2026-12-01T00:00:00Z", completed: 2, total: 8,
    decisions: 1, waiting: 1, blocked: 1, progress: { done: 2, running: 1, waiting: 1, joining: 0, blocked: 1 } };
  const group = { key: "r", title: run.name, run, finished: false, rows: [
    { key: "w", status: "needs_input", order: 0, flowState: sidebarFlowState({ phase: "waiting", waitingFor: "delivery" }) }] };
  const html = renderToStaticMarkup(h(SidebarFrame, {
    colors: { surface0: "#181b1a", surface2: "#888888", foregroundMuted: "#999999" },
    Icon: ({ name }) => h("svg", { "data-icon": name }), style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [],
  }, h(SidebarRunSection, { group, collapsed: false, more: false, onFold() {}, onMore() {},
    renderRow: row => h(SidebarWorkspace, { key: row.key, name: "迁移玩家存档", metadata: { project: "Atlas_VR", branch: "main" }, identity: "atlas",
      status: row.status, flowState: row.flowState, selected: false, expanded: false, expandable: false }) })));
  const { document } = parseHTML(html);
  const header = document.querySelector('[aria-label="Atlas | 头显试玩评审分组"]');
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
