import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createContext, createElement as h, useContext, useState } from "react";
export { ScrollView } from "react-native-web";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { findSvgIconProblem } from "@getpaseo/plugin";
import { createEntityRefs, PluginClientStateProvider } from "@getpaseo/plugin/client/host";
import { changesSummaryRpc } from "../shared/changes.ts";
import { badgesRpc, listFlows } from "../shared/flow.ts";
import { sidebarFlowState } from "../client/agents.ts";
import { hostRpcSources } from "../client/host-rpc.ts";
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
export { useAgent, useAgents, useProject, useProjects, useRpc, useWorkspace, useWorkspaceLayout, useWorkspaces } from "@getpaseo/plugin/client";
export const Icon = ({name, icon, size}) => icon?.svg ? h("span",{"data-svg":icon.svg,"data-size":size}) : name==="Ellipsis" ? h("span",{"data-icon":name}) : null, Modal = Icon, TextInput = Icon, SettingsCard = Icon,
  SettingsInput = Icon, ComposerPill = Icon, copyText = async () => {}, useToast = () => ({});
// Expose only the ProjectRef passed to Paseo. The stand-in never picks a source or loads artwork.
export function ProjectIcon({ project }) {
  return h("span", { "data-project": project.hostId + "/" + project.id });
}
const host = { serverId: "preview", label: "Preview", status: "online" };
const Hosts = createContext([host]);
const directories = new Map();
export const useHosts = () => useContext(Hosts);
export const useSettings = ({ schema }) => ({ status: "ready", values: schema.parse({}) });
export function getPaseoClient(hostId) {
  const { projects = [], entries = [] } = directories.get(hostId) ?? {};
  const subscription = { ready: Promise.resolve(), subscribe() {}, async release() {} };
  return { observeEvents: () => subscription, projects: { list: async () => ({ projects }) },
    workspaces: { subscribe: () => () => {}, list: async () => ({ entries, pageInfo: {}, subscription }) } };
}

async function mountSidebar(t, { client, navigation, workspaces, projects = [] }) {
  const imports = registerHooks({ ...previewLoader, resolve(specifier, context, next) {
    if (specifier === "@getpaseo/plugin/client" || specifier === "@getpaseo/plugin/client/ui")
      return { url: import.meta.url, shortCircuit: true };
    return previewLoader.resolve(specifier, context, next);
  } });
  const { FlowSidebar } = await import("../client/flow-sidebar.tsx").finally(() => imports.deregister());
  const snapshot = { workspaces, projects, agents: [], terminals: [] };
  const source = { subscribe: () => () => {}, getSnapshot: () => snapshot,
    getWorkspace: key => workspaces.find(w => w.ref === key) ?? null,
    getProject: key => projects.find(p => p.ref === key) ?? null };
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
  function render(hosts = [host], active = { workspace: null, agent: null }) {
    root.render(h(QueryClientProvider, { client: cache }, h(PluginClientStateProvider, { source },
      h(Hosts.Provider, { value: hosts }, h(FlowSidebar, { client, navigation,
        active, layout: { compact: true },
        theme: { colors: { surface0: "#181b1a", surface2: "#888888", foregroundMuted: "#999999" } } })))));
  }
  return { document: window.document, render, cache };
}

test("Paseo 0.22 renders standalone and project workspaces together and opens the correct native workspace", async t => {
  const refs = createEntityRefs(), project = refs.project(host.serverId, "repo"), opened = [];
  const workspaces = ["Research", "Library"].map((name, index) => ({
    ref:refs.workspace(host.serverId,name), hostId:host.serverId, id:name, name, title:null, directory:"/" + name,
    indicator:index ? "running" : "waiting", project:index ? project : null, projectId:index ? project.id : null,
    projectDisplayName:index ? "Atlas" : null, projectKind:index ? "non_git" : null, projectRootPath:index ? "/repo" : null,
  }));
  const navigation = {openWorkspace:ref => opened.push(ref.key)};
  const client = {paseo:{hosts:{list:async () => ({self:host})}}, rpc:async method => {
    if (method === badgesRpc) return [];
    assert.equal(method,listFlows);
    return {drawings:[],runs:[]};
  }};
  const {document,render} = await mountSidebar(t,{client,navigation,workspaces,projects:[{ref:project,hostId:host.serverId,displayName:"Atlas"}]});
  render();
  const rows = () => [...document.querySelectorAll('[data-testid="coco-workspace-row"]')];
  await t.waitFor(() => assert.equal(rows().length, 2));
  for (const [index,ws] of workspaces.entries()) {
    const row = rows().find(el => el.querySelector('[data-testid="coco-workspace-title"]').textContent === ws.name);
    assert.ok(row);
    assert.equal(row.querySelector("[data-project]")?.getAttribute("data-project"),index ? host.serverId+"/repo" : undefined);
    assert.equal(row.querySelector('[data-testid="coco-meta-Folder"]')?.textContent,index ? "Atlas" : undefined);
    assert.equal(row.querySelector('[data-testid="coco-meta-Server"]')?.textContent,host.label);
    const button = row.querySelector('[data-testid="coco-workspace-title"]').closest('[role="button"]');
    button.dispatchEvent(Object.assign(new window.Event("click", {bubbles:true}),{altKey:false}));
  }
  assert.deepEqual(opened,workspaces.map(w => w.ref.key));
});

test("「显示待归档工作区」默认关闭：侧栏画面里没有「待归档」，等 PR 的接力工作区显示「空闲」", async t => {
  const refs = createEntityRefs(), project = refs.project(host.serverId, "p");
  const workspaces = ["finished", "waiting"].map(id => ({ ref: refs.workspace(host.serverId, id), id, hostId: host.serverId, project,
    projectId: project.id, projectKind: "non_git", projectDisplayName: "Preview", indicator: "done", name: id, title: null }));
  const relay = (workspace, count, extra) => Array.from({ length: count }, (_, i) => ({ agent: workspace + i, node: workspace + i, nodeId: workspace + i, visit: 1,
    tag: "示例", run: "r", round: i + 1, phase: "done", action: "", workspace, createdFor: workspace + 0, relay: { source: workspace + 0, position: i + 1, summary: "" }, ...extra }));
  const badges = badgesRpc.output.parse([...relay("finished", 3, { pendingArchive: true }), ...relay("waiting", 2)]);
  const run = { id: "r", flow: "f", name: "示例", status: "active", started: "2026-12-30T00:00:00Z", completed: 5, total: 9, decisions: 0, pendingArchive: 3 };
  const client = { paseo: { hosts: { list: async () => ({ self: host }) } }, rpc: async method => {
    if (method === badgesRpc) return badges;
    assert.equal(method, listFlows);
    return listFlows.output.parse({ drawings: [], runs: [run] });
  } };
  const { document, render } = await mountSidebar(t, { client, workspaces });
  render();
  const text = id => [...document.querySelectorAll(`[data-testid="${id}"]`)].map(el => el.textContent);
  await t.waitFor(() => assert.deepEqual(text("coco-flow-state"), ["空闲"]));
  assert.deepEqual(text("coco-workspace-title"), ["接力 2/2-waiting"]);
  assert.doesNotMatch(document.body.textContent, /待归档|finished/);
});

// FlowSidebar joins the workspace title and the badge before it renders SidebarWorkspace.
async function sidebarTitle(t, title, badge) {
  const refs = createEntityRefs(), ref = refs.workspace(host.serverId, "w"), project = refs.project(host.serverId, "p");
  const workspace = { ref, id: ref.id, hostId: ref.hostId, project, projectId: project.id, projectKind: "non_git",
    projectDisplayName: "Preview", indicator: "running", name: "workspace", title };
  const badges = badgesRpc.output.parse(badge ? [{ ...badge, workspace: ref.id, agent: "a", run: "r",
    round: 1, phase: "running", action: "" }] : []);
  const client = { paseo: { hosts: { list: async () => ({ self: host }) } }, rpc: async method => {
    if (method === badgesRpc) return badges;
    assert.equal(method, listFlows);
    return { drawings: [], runs: [] };
  } };
  const { document, render } = await mountSidebar(t, { client, workspaces: [workspace] });
  render();
  const rowTitle = () => document.querySelector('[data-testid="coco-workspace-title"]');
  await t.waitFor(() => {
    assert.ok(rowTitle());
    assert.equal(document.querySelectorAll('[data-testid="coco-flow-state"]').length, badges.length);
  });
  return rowTitle().textContent;
}

const local = { tag: "示例", node: "07 坐火交互\n核对进入与中断", ownWorkspace: true };
const remote = { tag: "示例", node: "远端核对\r\n检查报告", originHost: "origin" };
const legacyTitle = "示例 · 07 坐火交互\n核对进入与中断";
test("接力拨动不跳转，历史只选中正在查看的轮次，宿主卸载弹窗后再跳转", async t => {
  const imports=registerHooks({...previewLoader,resolve(specifier,context,next){
    if(specifier==="@getpaseo/plugin/client" || specifier==="@getpaseo/plugin/client/ui")
      return {url:import.meta.url,shortCircuit:true};
    return previewLoader.resolve(specifier,context,next);
  }});
  const {RelayControl}=await import("../client/relay-pill.tsx").finally(()=>imports.deregister());
  const {window}=parseHTML("<html><body><main></main></body></html>"),doc=window.document;
  const before=globalThis.window;
  globalThis.window=window;
  const root=createRoot(doc.querySelector("main"));
  t.after(()=>{root.unmount();if(before)globalThis.window=before;else delete globalThis.window;});
  const sessions=Array.from({length:8},(_,i)=>({agent:"a"+(i+1),node:"任务",phase:"done",relay:{position:i+1}}));
  const jumps=[];
  let dismiss,closeRequested=false;
  function Host({items=sessions}){
    const [Menu,setMenu]=useState(null);
    dismiss=()=>setMenu(null);
    return h("div",null,h(RelayControl,{sessions:items,agentId:"a4",project:"test",
      c:{surface0:"#181b1a",surface2:"#272a29",foreground:"#fafafa"},openPopover:body=>setMenu(()=>body),
      select:b=>jumps.push([b.agent,!!doc.querySelector('[role="menuitem"]')])}),
      Menu&&h(Menu,{close:()=>{closeRequested=true;}}));
  }
  root.render(h(Host));
  const buttons=()=>[...doc.querySelectorAll('[role="button"]')];
  const click=el=>el.dispatchEvent(Object.assign(new window.Event("click",{bubbles:true}),{altKey:false}));
  const check=async labels=>t.waitFor(()=>{
    assert.deepEqual(buttons().map(b=>b.querySelector("[data-icon]")?.getAttribute("data-icon")??b.textContent),labels);
    assert.equal(buttons()[0].getAttribute("aria-expanded"),"false");
    assert.equal(doc.querySelector('[aria-selected="true"]').textContent,"4");
    assert.deepEqual(jumps,[]);
  });
  await check(["接力","Ellipsis","2","3","4","5","6","Ellipsis"]);
  const label=buttons()[0], selected=doc.querySelector('[aria-selected="true"]');
  const normal=label.style.backgroundColor;
  click(label);
  await t.waitFor(()=>assert.equal(label.getAttribute("aria-expanded"),"true"));
  assert.notEqual(label.style.backgroundColor,normal);
  assert.equal(label.style.backgroundColor,selected.style.backgroundColor);
  const rows=()=>[...doc.querySelectorAll('[role="menuitem"]')];
  assert.equal(rows().length,8);
  assert.equal(doc.querySelector('[role="switch"]'),null);
  assert.doesNotMatch(doc.body.textContent,/收起已交付标签|仅影响本机/);
  assert.deepEqual(rows().map(r=>r.getAttribute("aria-selected")),["false","false","false","false","true","false","false","false"]);
  assert.notEqual(rows()[0].style.backgroundColor,rows()[4].style.backgroundColor);
  root.render(h(Host,{items:sessions.map(s=>s.agent==="a8"?{...s,node:"新交付"}:s)}));
  await t.waitFor(()=>assert.match(rows()[0].textContent,/新交付/));
  assert.equal(rows()[4].getAttribute("aria-selected"),"true");
  dismiss();
  await t.waitFor(()=>assert.equal(label.getAttribute("aria-expanded"),"false"));
  assert.equal(label.style.backgroundColor,normal);
  click(buttons()[1]);
  await check(["接力","1","2","3","4","5","Ellipsis"]);
  click(buttons().at(-1));
  await check(["接力","Ellipsis","3","4","5","6","7","Ellipsis"]);
  click(buttons().at(-1));
  await check(["接力","Ellipsis","4","5","6","7","8"]);
  click(label);
  await t.waitFor(()=>assert.equal(rows().length,8));
  click(rows()[0]);
  await t.waitFor(()=>assert.equal(closeRequested,true));
  assert.deepEqual(jumps,[]);
  dismiss();
  await t.waitFor(()=>assert.deepEqual(jumps,[["a8",false]]));
  assert.equal(label.getAttribute("aria-expanded"),"false");
  click(buttons().find(button=>button.textContent==="6"));
  await t.waitFor(()=>assert.deepEqual(jumps,[["a8",false],["a6",false]]));
});

test("接力标题跟随正在回看的原生会话，工作区名、工作状态均不改变", async t => {
  const refs = createEntityRefs(), ref = refs.workspace(host.serverId, "w"), project = refs.project(host.serverId, "p");
  const ws = {ref,id:ref.id,hostId:ref.hostId,project,projectId:project.id,projectKind:"non_git",
    projectDisplayName:"Preview",indicator:"running",name:"workspace",title:"Update Figma"};
  const badges = badgesRpc.output.parse([1,2,3,4,5].map(n=>({...local,workspace:ref.id,agent:"a"+n,run:"r",
    round:n,phase:n===5?"waiting":"done",action:"",relay:{source:"start",position:n,summary:""}})));
  const client = {paseo:{hosts:{list:async()=>({self:host})}},rpc:async method=>method===badgesRpc?badges:{drawings:[],runs:[]}};
  const {document,render} = await mountSidebar(t,{client,workspaces:[ws]});
  for (const n of [5,1,3]) {
    render([host],{workspace:ref,agent:refs.agent(host.serverId,"a"+n)});
    await t.waitFor(()=>{
      // The count stands out from the name. The dash between them doesn't.
      assert.equal(document.querySelector('[data-testid="flow-relay-prefix"]')?.textContent,"接力 "+n+"/5");
      assert.equal(document.querySelector('[data-testid="coco-workspace-title"]').textContent,"接力 "+n+"/5-Update Figma");
      assert.equal(document.querySelector('[data-testid="coco-flow-state"]').textContent,"待回复");
    });
  }
});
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

const east = { hostId: "east", projectId: "a", projectKey: "remote:orbit" };
const west = { hostId: "west", projectId: "b", projectKey: "remote:orbit" };
const illustrated = { ...west, projectIconRevision: "auto-b" };

async function iconSidebar(t, placements) {
  const refs = createEntityRefs(), projects = [], workspaces = [];
  const hosts = ["east", "west"].map(serverId => ({ serverId, label: serverId, status: "online" }));
  for (const { serverId } of hosts) directories.set(serverId, { projects: [], entries: [] });
  t.after(() => directories.clear());
  for (const { hostId, ...record } of placements) {
    const project = refs.project(hostId, record.projectId), ref = refs.workspace(hostId, "w-" + project.id);
    const directory = directories.get(hostId);
    const descriptor = { projectId: project.id, projectKind: "git", projectDisplayName: "Orbit", projectRootPath: "/" + project.id,
      projectCustomIconRevision: record.projectCustomIconRevision };
    directory.projects.push({ ...descriptor, ...record });
    directory.entries.push({ ...descriptor, id: ref.id, name: ref.id,
      scripts: [{ type: "service", lifecycle: "running", scriptName: "build", health: "healthy" }] });
    projects.push({ ref: project, hostId, displayName: descriptor.projectDisplayName, kind: "git",
      rootPath: descriptor.projectRootPath, iconRevision: record.projectCustomIconRevision ?? record.projectIconRevision ?? null });
    workspaces.push({ ref, hostId, id: ref.id, project, projectId: project.id, projectKind: "git", indicator: "running",
      projectDisplayName: descriptor.projectDisplayName, name: ref.id, title: hostId + "/" + project.id });
  }

  const opened = [], summaries = [];
  const navigation = { openWorkspace: ref => opened.push(ref.hostId + "/" + ref.id) };
  const rpc = owner => async (method, input) => {
    if (method === badgesRpc) return [];
    if (method === listFlows) return { drawings: [], runs: [] };
    assert.equal(method, changesSummaryRpc);
    summaries.push(owner + "/" + input.workspaceId);
    return changesSummaryRpc.output.parse({ enabled: true,
      git: { added: owner === "east" ? 11 : 22, deleted: 0, files: { added: 0, deleted: 0, edited: 1 } },
      lfs: { files: 0, bytes: null } });
  };
  const client = { paseo: { hosts: { list: async () => ({ self: hosts[0] }) } }, rpc: rpc("east") };
  const { document, render, cache } = await mountSidebar(t, { client, navigation, workspaces, projects });
  t.after(hostRpcSources.register("west", { rpc: rpc("west"), openScreen() {} }));
  render(hosts);
  const row = title => [...document.querySelectorAll('[data-testid="coco-workspace-row"]')]
    .find(el => el.querySelector('[data-testid="coco-workspace-title"]').textContent === title);
  // Service labels arrive with the same per-host directory snapshots as the project keys and revisions.
  await t.waitFor(() => {
    for (const { title } of workspaces) assert.equal(row(title)?.querySelector('[data-testid="coco-meta-Globe"]')?.textContent, "build");
  });
  const icon = title => row(title).querySelector('[data-testid="coco-project-tile"] [data-project]').getAttribute("data-project");
  async function routes() {
    summaries.length = 0;
    await cache.refetchQueries({ type: "active" }, { throwOnError: true });
    return summaries.slice().sort();
  }
  return { row, icon, opened, routes, render, hosts };
}

for (const [label, placements, expected] of [
  ["同名不同来源不借图", [east, { ...illustrated, projectKey: "remote:fork" }], ["east/a", "west/b"]],
  ["没有项目键时不按名称借图", [{ ...east, projectKey: undefined }, { ...illustrated, projectKey: undefined }], ["east/a", "west/b"]],
  ["各自手设的图标保留在原行", [{ ...east, projectCustomIconRevision: "upload-a" },
    { ...west, projectCustomIconRevision: "upload-b" }], ["east/a", "west/b"]],
]) {
  test("项目图标 · " + label, async t => {
    const { icon } = await iconSidebar(t, placements);
    assert.deepEqual([icon("east/a"), icon("west/b")], expected);
  });
}

test("项目图标 · 手设图标不被另一台的自动图标替换", async t => {
  const { icon } = await iconSidebar(t, [{ ...east, projectCustomIconRevision: "upload-a" }, illustrated]);
  assert.equal(icon("east/a"), "east/a");
});

for (const [label, placements] of [
  ["重复检出的两份都不借另一台的图", [east, { ...east, projectId: "clone" }, illustrated]],
  ["另一台不从重复检出中挑选图源", [east, { ...east, projectId: "clone", projectIconRevision: "auto-clone" }, west]],
]) {
  test("项目图标 · " + label, async t => {
    const { icon } = await iconSidebar(t, placements);
    assert.deepEqual([icon("east/a"), icon("east/clone"), icon("west/b")], ["east/a", "east/clone", "west/b"]);
  });
}

test("项目图标 · 只有远端有图时点击图标和行、读取差异仍指向各自工作区", async t => {
  const { row, opened, routes } = await iconSidebar(t, [east, illustrated]);
  assert.deepEqual(await routes(), ["east/w-a", "west/w-b"]);
  await t.waitFor(() => {
    assert.match(row("east/a").textContent, /\+11\b/);
    assert.match(row("west/b").textContent, /\+22\b/);
  });
  for (const title of ["east/a", "west/b"]) {
    assert.equal(row(title).querySelector('[data-testid="coco-meta-Server"]').textContent, title.split("/")[0]);
    for (const id of ["coco-project-tile", "coco-workspace-title"]) {
      const button = row(title).querySelector('[data-testid="' + id + '"]').closest('[role="button"]');
      button.dispatchEvent(Object.assign(new window.Event("click", { bubbles: true }), { altKey: false }));
    }
  }
  assert.deepEqual(opened, ["east/w-a", "east/w-a", "west/w-b", "west/w-b"]);
});

test("项目图标 · 远端离线时保留本机图源，重连收到新目录后恢复两台主机的差异 RPC", async t => {
  const { row, icon, routes, render, hosts } = await iconSidebar(t, [east, illustrated]);
  const [localHost, peer] = hosts;
  render([localHost, { ...peer, label: "west offline", status: "offline" }]);
  await t.waitFor(() => assert.equal(row("west/b").querySelector('[data-testid="coco-meta-Server"]').textContent, "west offline"));
  assert.equal(icon("east/a"), "east/a");
  assert.deepEqual(await routes(), ["east/w-a"]);

  const directory = directories.get("west");
  directory.entries = directory.entries.map(w => ({ ...w, scripts: [{ ...w.scripts[0], scriptName: "reconnected" }] }));
  render(hosts);
  await t.waitFor(() => assert.equal(row("west/b").querySelector('[data-testid="coco-meta-Globe"]').textContent, "reconnected"));
  assert.deepEqual(await routes(), ["east/w-a", "west/w-b"]);
});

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
  assert.equal(state.textContent, "待验收");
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

test("侧栏把领航员排在所属运行的分组里，点击打开它的工作区，用户改过的名称保留", async t => {
  const refs = createEntityRefs(), project = refs.project(host.serverId, "p"), opened = [];
  const at = (id, title) => ({ ref: refs.workspace(host.serverId, id), id, hostId: host.serverId, project, projectId: project.id,
    projectKind: "non_git", projectDisplayName: "Preview", indicator: "done", name: id, title });
  const workspaces = [at("nav", "领航员 · 示例运行"), at("task", "甲"), at("plain", "普通工作区")];
  const badges = badgesRpc.output.parse([{ agent: "a", node: "甲", nodeId: "a", visit: 1, tag: "示例运行", run: "r", round: 1, phase: "running",
    action: "", activity: "idle", workspace: "task", ownWorkspace: true }]);
  let run = { id: "r", flow: "f", name: "示例运行", status: "active", started: "2026-12-30T00:00:00Z", completed: 0, total: 1, decisions: 0, navigator: { workspace: "nav" } };
  const client = { paseo: { hosts: { list: async () => ({ self: host }) } }, rpc: async method =>
    method === badgesRpc ? badges : listFlows.output.parse({ drawings: [], runs: [run] }) };
  const { document, render, cache } = await mountSidebar(t, { client, workspaces, navigation: { openWorkspace: ref => opened.push(ref.id) } });
  render();
  const groups = () => [...document.querySelectorAll('[data-testid="coco-run-group"]')].map(group => [group.querySelector('[role="heading"]').textContent,
    ...[...group.querySelectorAll('[data-testid="coco-workspace-row"]')].map(row => [row.querySelector('[data-testid="coco-workspace-title"]').textContent,
      row.querySelector('[data-testid="coco-flow-state"]')?.textContent])]);
  await t.waitFor(() => assert.deepEqual(groups(), [["示例运行", ["甲", "空闲"], ["领航员", undefined]], ["其他工作区", ["普通工作区", undefined]]]));
  const title = [...document.querySelectorAll('[data-testid="coco-workspace-title"]')].find(el => el.textContent === "领航员");
  title.closest('[role="button"]').dispatchEvent(Object.assign(new window.Event("click", { bubbles: true }), { altKey: false }));
  await t.waitFor(() => assert.deepEqual(opened, ["nav"]));
  workspaces[0] = { ...workspaces[0], title: "盯进度" };
  run = { ...run, name: "示例运行二" };
  await cache.refetchQueries({ type: "active" }, { throwOnError: true });
  await t.waitFor(() => assert.deepEqual(groups()[0].at(-1), ["盯进度", undefined]));
});

test("领航员那一行：不显示分支、行数和 PR，右下是检查次数，右上是状态，打开开关才换成北极燕鸥图标", async t => {
  const refs = createEntityRefs(), project = refs.project(host.serverId, "p"), asked = [];
  // Both stand in folders with a branch, changes, a running service and a pull request. For 领航员 that is the project's own checkout.
  const at = (id, title) => ({ ref: refs.workspace(host.serverId, id), id, hostId: host.serverId, project, projectId: project.id,
    projectKind: "git", projectDisplayName: "Preview", branch: "dev/base", diffStat: { additions: 41, deletions: 7 }, indicator: "done", name: id, title });
  const entry = id => ({ id, name: id, projectId: project.id, projectKind: "git", projectDisplayName: "Preview", projectRootPath: "/repo",
    scripts: [{ type: "service", lifecycle: "running", scriptName: "build", health: "healthy" }],
    githubRuntime: { pullRequest: { number: 12, url: "https://example.com/pr/12", title: "PR", state: "open", isMerged: false, isDraft: false, checksStatus: "pending", checks: [] } } });
  directories.set(host.serverId, { projects: [], entries: [entry("nav"), entry("task")] });
  t.after(() => directories.clear());
  const workspaces = [at("nav", "领航员 · 示例运行"), at("task", "甲")];
  const badges = badgesRpc.output.parse([{ agent: "a", node: "甲", nodeId: "a", visit: 1, tag: "示例运行", run: "r", round: 1, phase: "running",
    action: "", activity: "idle", workspace: "task", ownWorkspace: true }]);
  let navigator = { workspace: "nav", checks: 12, status: "normal" };
  const client = { paseo: { hosts: { list: async () => ({ self: host }) } }, rpc: async (method, input) => {
    if (method === badgesRpc) return badges;
    if (method === changesSummaryRpc) {
      asked.push(input.workspaceId);
      return changesSummaryRpc.output.parse({ enabled: true, git: { added: 41, deleted: 7, files: { added: 0, deleted: 0, edited: 1 } }, lfs: { files: 0, bytes: null } });
    }
    assert.equal(method, listFlows);
    return listFlows.output.parse({ drawings: [], runs: [{ id: "r", flow: "f", name: "示例运行", status: "active", started: "2026-12-30T00:00:00Z",
      completed: 0, total: 1, decisions: 0, navigator }] });
  } };
  const { document, render, cache } = await mountSidebar(t, { client, workspaces });
  render();
  const row = title => [...document.querySelectorAll('[data-testid="coco-workspace-row"]')]
    .find(el => el.querySelector('[data-testid="coco-workspace-title"]').textContent === title);
  const text = (title, id) => row(title)?.querySelector('[data-testid="' + id + '"]')?.textContent;
  const metas = title => [...row(title).querySelectorAll('[data-testid^="coco-meta-"]')].map(el => el.getAttribute("data-testid").slice(10));
  const shows = async next => { navigator = next; await cache.refetchQueries({ type: "active" }, { throwOnError: true }); };
  // The ordinary row shows all of it, so its absence on the other one means something.
  await t.waitFor(() => {
    assert.deepEqual(metas("甲"), ["GitBranch", "Folder", "Server", "request", "checks", "Globe"]);
    assert.match(row("甲").textContent, /\+41.*dev\/base.*#12.*build/);
    assert.equal(text("领航员", "coco-flow-state"), "第 12 次");
  });
  assert.deepEqual(metas("领航员"), ["Folder", "Server"]);
  assert.equal(row("领航员").textContent, "领航员正常Preview·Preview第 12 次");
  assert.equal(text("甲", "coco-row-finding"), undefined);
  // Nor does it ask the host for its line counts.
  asked.length = 0;
  await shows(navigator);
  assert.deepEqual(asked, ["task"]);

  const colors = new Set();
  for (const [status, label] of [["normal", "正常"], ["attention", "需要注意"], ["blocked", "阻断"]]) {
    await shows({ ...navigator, status });
    await t.waitFor(() => assert.equal(text("领航员", "coco-row-finding"), label));
    colors.add(row("领航员").querySelector('[data-testid="coco-row-finding"]').style.color);
  }
  assert.equal(colors.size, 3);

  // The switch on the host that started the run decides on the icon.
  const icon = title => ["data-project", "data-size", "data-svg"].map(name =>
    row(title).querySelector('[data-testid="coco-project-tile"] [' + name + "]")?.getAttribute(name));
  assert.deepEqual(icon("领航员"), ["preview/p", undefined, undefined]);
  await shows({ ...navigator, icon: true });
  await t.waitFor(() => assert.deepEqual(icon("领航员").slice(0, 2), [undefined, "16"]));
  const drawing = icon("领航员")[2];
  assert.equal(findSvgIconProblem(drawing), null);
  assert.match(drawing, /<rect width="64" height="64" rx="16"/);
  assert.deepEqual(icon("甲"), ["preview/p", undefined, undefined]);

  // Before the first check, and while it doesn't check, the row has neither.
  await shows({ workspace: "nav" });
  await t.waitFor(() => assert.equal(text("领航员", "coco-row-finding"), undefined));
  assert.equal(text("领航员", "coco-flow-state"), undefined);
  assert.equal(row("领航员").textContent, "领航员Preview·Preview");
});
