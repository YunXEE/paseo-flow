import { useEffect, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { skipToken, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon, copyText } from "@getpaseo/plugin/client/ui";
import { useAgent, useAgents, useHosts, useProjects, useRpc, useSettings, useWorkspace, useWorkspaces,
  type AgentRef, type PluginClientContext, type PluginSidebarViewProps, type WorkspaceRef } from "@getpaseo/plugin/client";
import type { PaseoWorkspace } from "@getpaseo/client";
import { sidebarRpc } from "../shared/changes";
import { badgesRpc, type Badge } from "../shared/flow";
import { useProjectMode } from "./project-mode";
import { openSidebarConversation, openSidebarWorkbench, openSidebarWorkspace, sidebarAgent, subscribeTaskSelection } from "./flow-task-navigation";
import { phaseLabels } from "./flow-ui";
import { SidebarAgent, SidebarAgentNotice, SidebarFrame, SidebarWorkspace } from "./sidebar-rows";
import { sidebarChangeCounts, type DiffCounts } from "./pill-model";
import { defaultSidebarStyle } from "./sidebar-style";
import { useDisplayPreferences, sidebarSettings } from "./sidebar-settings";
import type { RowStatus, SidebarIcon } from "./sidebar-status";
import { projectIconRpc } from "../shared/project-icon";
import { useAgentChanges } from "./agent-changes";
import { selectRunningService, useSidebarDirectory } from "./sidebar-services";
import { forgeMetadata } from "./sidebar-metadata";
import { projectCatalog, sidebarSections, type SidebarDisplay, type SidebarProject } from "./sidebar-display";
import { ProjectImage, SidebarDirectory, type MoveActions } from "./sidebar-directory";
import { readPlacementArtwork, selectProjectArtwork, type ProjectArtwork } from "./sidebar-project-icons";
import { hostRpcSources } from "./host-rpc";

type Props = PluginSidebarViewProps & { client: PluginClientContext };
type HostCommands = NonNullable<ReturnType<typeof hostRpcSources.getCommands>>;
const subscribeHosts = (listener: () => void) => hostRpcSources.subscribe(listener);
const statuses = { initializing: "启动中", running: "运行中", idle: "空闲", error: "出错", closed: "已关闭" };

const SidebarGlyph: SidebarIcon = ({ name, svg, rotate, size, color }) => svg ?
  <View style={{ transform: [{ rotate: (rotate || 0) + "deg" }] }}><Icon icon={{ svg }} size={size} color={color}/></View> :
  <Icon name={name || "Circle"} color={color} size={size}/>;

export function FlowSidebar(p: Props) {
  const [expanded, setExpanded] = useState(() => new Set(p.active.workspace ? [p.active.workspace.key] : []));
  const [host, setHost] = useState("");
  const hosts = useHosts();
  const directories = useSidebarDirectory(hosts);
  const preferences = useDisplayPreferences();
  const { display, onDisplay } = preferences;
  const current = p.active.workspace;
  const selectedChild = useSyncExternalStore(subscribeTaskSelection,
    () => current ? sidebarAgent(current.hostId, current.id) : null);
  useEffect(() => {
    let mounted = true;
    void p.client.paseo.hosts.list().then(({ self }) => { if (mounted) setHost(self.serverId); }, () => {});
    return () => { mounted = false; };
  }, [p.client]);
  const settings = useSettings(sidebarSettings);
  const projectGroups = useProjects({ groupBy: project => ({ key: project.ref.key, title: project.displayName }) });
  const refs = new Map(projectGroups.flatMap(g => g.items.map(ref => [ref.key, ref] as const)));
  const projects = projectCatalog(projectGroups.flatMap(g => g.items.map(ref => {
    const record = directories.get(ref.hostId)?.projects.get(ref.id);
    return { key: ref.key, hostId: ref.hostId, identity: record?.projectKey, name: g.title || record?.projectDisplayName || ref.id, customName: record?.projectCustomName };
  })));
  const byPlacement = new Map(projects.flatMap(project => project.placements.map(p => [p.key, project] as const)));
  const iconsRpc = useRpc(projectIconRpc), cache = useQueryClient();
  useEffect(() => hostRpcSources.subscribe(id => { void cache.invalidateQueries({queryKey:["coco-project-icon", id]}); }), [cache]);
  const iconTargets = [...refs.values()].map(ref => ({ ref, record: directories.get(ref.hostId)?.projects.get(ref.id) }));
  const online = new Set(hosts.filter(h => h.status === "online").map(h => h.serverId));
  const iconResults = useQueries({ queries: iconTargets.map(({ref, record}) => ({
    queryKey: ["coco-project-icon", ref.hostId, ref.id, record?.projectIconRevision ?? record?.projectCustomIconRevision],
    enabled: online.has(ref.hostId) && !!record,
    queryFn: () => readPlacementArtwork(ref, record?.projectIconRevision, async project => (await iconsRpc({host:ref.hostId, project})).image),
    staleTime: 300000, retry: 1,
  })) });
  const artworks = new Map(iconTargets.map(({ref, record}, i) => [ref.key, {
    identity: JSON.stringify([ref.hostId, ref.id]), custom: !!record?.projectCustomIconRevision, image: iconResults[i].data ?? null,
  }]));
  const byProject = useWorkspaces({ where: w => !w.archivingAt && (display.background || !w.background), groupBy: w => w.project.key });
  const byStatus = useWorkspaces({ groupBy: w => w.indicator });
  const pinned = new Set(useWorkspaces({ where: w => !!w.pinnedAt }).map(w => w.key));
  const indicators = new Map(byStatus.flatMap(g => g.items.map(w => [w.key, g.key as WorkspaceIndicator] as const)));
  const workspaces = new Map(byProject.flatMap(g => g.items.map(w => [w.key, w] as const)));
  const rows = byProject.flatMap(g => g.items.map(w => {
    const raw = directories.get(w.hostId)?.rows.get(w.id);
    return { key: w.key, name: raw?.title || raw?.name || w.id, placement: g.key, hostId: w.hostId,
      status: indicators.get(w.key) ?? "done", created: raw?.createdAt, prompt: raw?.lastUserMessageAt, statusAt: raw?.statusEnteredAt,
      pinned: pinned.has(w.key) ? raw?.pinnedAt || "1970-01-01T00:00:00Z" : null };
  }));
  const sections = sidebarSections(projects, rows, display);
  const target = (project: SidebarProject) => {
    const online = project.placements.filter(x => hosts.some(h => h.serverId === x.hostId && h.status === "online"));
    const chosen = online.find(x => x.hostId === p.active.workspace?.hostId) || online.find(x => x.hostId === host) || online[0];
    return chosen ? refs.get(chosen.key) : undefined;
  };
  const c = p.theme.colors;
  const renderIcon = (project: SidebarProject, size?: number) => {
    const full = byPlacement.get(project.placements[0].key) ?? project;
    return <ProjectImage name={project.name} {...selectProjectArtwork(full, artworks, target(project)?.hostId)} size={size}/>;
  };
  function toggle(key: string) {
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  return <SidebarFrame colors={c} Icon={SidebarGlyph} style={settings.status === "ready" ? settings.values : defaultSidebarStyle} compact={p.layout.compact}
    {...preferences}
    projects={projects} hosts={hosts.map(h => ({ key: h.serverId, name: h.label, online: h.status === "online" }))} renderProjectIcon={renderIcon}
    onWorkbench={() => {
      const owner = current && online.has(current.hostId) ? hostRpcSources.getCommands(current.hostId) ?? (current.hostId === host ? p.client : undefined) : undefined;
      openSidebarWorkbench(p.client, current, owner);
      p.dismiss();
    }}
    onSettings={() => { p.client.openSettings("sidebar-style"); p.dismiss(); }}>
    <SidebarDirectory sections={sections} onDisplay={onDisplay}
      renderIcon={renderIcon}
      onCreate={project => { const ref = target(project); return ref ? () => p.navigation.openProject(ref) : undefined; }}
      renderRow={(row, inProject, moves) => {
        const w = workspaces.get(row.key)!;
        const project = byPlacement.get(row.placement);
        return <WorkspaceRow {...p} w={w} inProject={inProject} moves={moves} trailing={display.trailing} local={w.hostId === host} online={online.has(w.hostId)}
          artwork={project && selectProjectArtwork(project, artworks, w.hostId)}
          child={current?.key === w.key && p.active.agent?.id === selectedChild ? selectedChild : null}
          expanded={expanded.has(w.key)} toggle={() => toggle(w.key)} hostLabel={hosts.find(h => h.serverId === w.hostId)?.label}
          raw={directories.get(w.hostId)?.rows.get(w.id)}/>;
      }}/>
  </SidebarFrame>;
}


type WorkspaceProps = Props & { w: WorkspaceRef; artwork?: ProjectArtwork; child?: string | null; expanded: boolean; toggle: () => void; hostLabel?: string; raw?: PaseoWorkspace;
  inProject: boolean; moves?: MoveActions; trailing: SidebarDisplay["trailing"] };
function WorkspaceRow(p: WorkspaceProps & { local: boolean; online: boolean }) {
  const ws = useWorkspace(p.w);
  const installed = useSyncExternalStore(subscribeHosts, () => hostRpcSources.getCommands(p.w.hostId));
  const owner = p.online ? installed ?? (p.local ? p.client : undefined) : undefined;
  return ws ? <WorkspaceEntry {...p} ws={ws} owner={owner}/> : null;
}

function WorkspaceEntry(p: WorkspaceProps & { ws: PluginWorkspaceSnapshot; owner?: HostCommands }) {
  const { ws } = p, cwd = ws.directory || ws.projectRootPath;
  const owner = p.owner;
  const mode = useProjectMode(p.w.hostId, cwd, p.w.id, !!owner && ws.projectKind === "git", owner ?? null);
  const enhanced = !!owner && mode.isSuccess && mode.data.workspaceEnabled;
  const aggregate = enhanced && mode.data?.aggregateCommits === true;
  const agents = useAgents({ hosts: [p.w.hostId], where: a => enhanced && a.workspace.key === p.w.key && !a.background, orderBy: ["updatedAt", "desc"] });
  const stats = useQuery({
    queryKey: ["coco-sidebar-diff", p.w.hostId, p.w.id, cwd, ws.name],
    enabled: aggregate && !p.expanded && p.trailing === "diff",
    queryFn: owner ? async () => (await owner.rpc(sidebarRpc, { items: [{ id: p.w.id, name: ws.name, cwd }] })).items[0] ?? null : skipToken,
    refetchInterval: 15000, staleTime: 10000, retry: false,
  });
  let counts: DiffCounts | null = ws.projectKind === "git" && ws.diffStat ? { added: ws.diffStat.additions, deleted: ws.diffStat.deletions } : null;
  const diff = stats.data;
  if (aggregate) counts = diff && !diff.error ? { added: diff.codeAdded, deleted: diff.codeDeleted, binary: diff.binaryFiles, commits: diff.unpushed } : null;
  const handle = () => p.client.paseo.workspaces.ref(p.w);
  return <SidebarWorkspace name={ws.title || ws.name}
    metadata={{ project: ws.projectDisplayName, branch: ws.projectKind === "git" ? ws.branch : null, host: p.hostLabel,
      service: p.raw && selectRunningService(p.raw.scripts), ...forgeMetadata(p.raw?.githubRuntime ?? null) }}
    inProject={p.inProject} timestamp={ws.statusEnteredAt}
    identity={p.artwork?.identity || JSON.stringify([ws.project.hostId, ws.project.id])} image={p.artwork?.image}
    status={ws.indicator} statusLabel={ws.indicatorLabel} taskCount={agents.length}
    expanded={p.expanded} expandable={enhanced} selected={p.active.workspace?.key === p.w.key && !(p.expanded && enhanced && p.child)}
    counts={counts} diffError={aggregate && !p.expanded && !!(stats.error || diff?.error)}
    onToggle={p.toggle} onOpen={() => { void openSidebarWorkspace(p.navigation, p.w); }} actions={{
      moves: p.moves, pinned: !!ws.pinnedAt, pin: async () => { await handle().setPinned(!ws.pinnedAt); },
      copy: () => copyText(cwd), rename: async title => { await handle().setTitle(title || null); },
      archive: async () => { const result = await handle().archive(); if (result.error) throw Error(result.error); },
    }}>
    {enhanced && owner && p.expanded && <AgentsList {...p} owner={owner} agents={agents} aggregate={aggregate && p.trailing === "diff"}/>}
  </SidebarWorkspace>;
}

function AgentsList(p: WorkspaceProps & { owner: HostCommands; agents: readonly AgentRef[]; aggregate: boolean }) {
  const badges = useQuery({ queryKey: ["flow-sidebar-badges", p.w.hostId], queryFn: () => p.owner.rpc(badgesRpc, {}), refetchInterval: 3500, retry: false });
  if (p.agents.length && badges.isLoading) return <SidebarAgentNotice>读取 Flow 任务…</SidebarAgentNotice>;
  return <>
    {badges.error && <SidebarAgentNotice warning>Flow 状态暂不可用</SidebarAgentNotice>}
    {p.agents.map((a, i) => <AgentRow key={a.key} {...p} reference={a} last={i === p.agents.length - 1}
      badge={badges.data?.find(b => b.workspace === p.w.id && b.agent === a.id)}/>)}
    {!p.agents.length && <SidebarAgentNotice>暂无会话</SidebarAgentNotice>}
  </>;
}

function AgentRow(p: WorkspaceProps & { owner: HostCommands; reference: AgentRef; badge?: Badge; aggregate: boolean; last: boolean }) {
  const agent = useAgent(p.reference), b = p.badge;
  const [errorText, setErrorText] = useState("");
  const { query } = useAgentChanges({ agent: p.reference, workspace: p.w }, p.aggregate, p.owner);
  if (!agent) return null;
  const permission = agent.attentionReason === "permission", error = agent.status === "error" || agent.attentionReason === "error";
  const phase: RowStatus = b ? ({ done: "done", blocked: "needs_input", running: "running", pending: "pending" } as const)[b.phase] :
    agent.status === "running" || agent.status === "initializing" ? "running" : agent.status === "closed" ? "done" : "idle";
  const state = permission ? "需要输入" : error ? "出错" : b ? phaseLabels[b.phase] : statuses[agent.status];
  const data = p.aggregate ? query.data : null;
  function show(view: "records" | "chat") {
    setErrorText("");
    void openSidebarConversation(p.navigation, p.owner, p.w, p.reference, b?.run, view, p.active)
      .catch(e => setErrorText(e instanceof Error ? e.message : String(e)));
  }
  return <><SidebarAgent name={b?.node || agent.title || agent.id} tag={b?.tag} round={b?.round} last={p.last}
    state={state} status={permission ? "needs_input" : error ? "failed" : phase} selected={p.child === p.reference.id}
    counts={data && sidebarChangeCounts(data)}
    onOpen={() => show("records")} onRun={b ? () => show("chat") : undefined}/>
    {!!errorText && <SidebarAgentNotice warning>{errorText}</SidebarAgentNotice>}</>;
}
