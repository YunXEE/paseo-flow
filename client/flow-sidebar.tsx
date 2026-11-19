import { useEffect, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon, copyText } from "@getpaseo/plugin/client/ui";
import { useAgent, useAgents, useHosts, useProject, useProjects, useRpc, useSettings, useWorkspace, useWorkspaces,
  type AgentRef, type PluginClientContext, type PluginSidebarViewProps, type ProjectRef, type WorkspaceRef } from "@getpaseo/plugin/client";
import type { PaseoWorkspace } from "@getpaseo/client";
import { sidebarRpc } from "../shared/changes";
import { badgesRpc, type Badge } from "../shared/flow";
import { useProjectMode } from "./project-mode";
import { openSidebarConversation, openSidebarWorkspace, sidebarAgent, subscribeTaskSelection } from "./flow-task-navigation";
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

type Props = PluginSidebarViewProps & { client: PluginClientContext };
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
  const renderIcon = (project: SidebarProject, size?: number) => <LiveProjectImage project={project}
    reference={target(project) ?? refs.get(project.placements[0].key)!} size={size}/>;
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
      const current = p.active.workspace;
      p.client.openScreen({ screenId: "flow", params: current?.hostId === host ? {workspace:current.id} : {} });
      p.dismiss();
    }}
    onSettings={() => { p.client.openSettings("sidebar-style"); p.dismiss(); }}>
    <SidebarDirectory sections={sections} onDisplay={onDisplay}
      renderIcon={renderIcon}
      onCreate={project => { const ref = target(project); return ref ? () => p.navigation.openProject(ref) : undefined; }}
      renderRow={(row, inProject, moves) => {
        const w = workspaces.get(row.key)!;
        return <WorkspaceRow {...p} w={w} inProject={inProject} moves={moves} trailing={display.trailing} local={w.hostId === host}
          child={current?.key === w.key && p.active.agent?.id === selectedChild ? selectedChild : null}
          expanded={expanded.has(w.key)} toggle={() => toggle(w.key)} hostLabel={hosts.find(h => h.serverId === w.hostId)?.label}
          raw={directories.get(w.hostId)?.rows.get(w.id)}/>;
      }}/>
  </SidebarFrame>;
}


function useProjectArtwork(ref: ProjectRef, enabled = true) {
  const revision = useProject(ref, project => project.iconRevision);
  const rpc = useRpc(projectIconRpc);
  return useQuery({ queryKey: ["coco-project-icon", ref.key, revision], enabled,
    queryFn: () => rpc({ host: ref.hostId, project: ref.id }), staleTime: 300000, retry: 1 });
}
function LiveProjectImage({ project, reference, size }: { project: SidebarProject; reference: ProjectRef; size?: number }) {
  const icon = useProjectArtwork(reference);
  return <ProjectImage name={project.name} identity={icon.data?.identity || project.placements[0].identity || reference.key} image={icon.data?.image} size={size}/>;
}
type WorkspaceProps = Props & { w: WorkspaceRef; child?: string | null; local: boolean; expanded: boolean; toggle: () => void; hostLabel?: string; raw?: PaseoWorkspace;
  inProject: boolean; moves?: MoveActions; trailing: SidebarDisplay["trailing"] };
function WorkspaceRow(p: WorkspaceProps) {
  const ws = useWorkspace(p.w);
  return ws ? <WorkspaceEntry {...p} ws={ws}/> : null;
}

function WorkspaceEntry(p: WorkspaceProps & { ws: PluginWorkspaceSnapshot }) {
  const { ws } = p, cwd = ws.directory || ws.projectRootPath;
  const icon = useProjectArtwork(ws.project, !p.inProject);
  const mode = useProjectMode(p.w.hostId, cwd, p.w.id, p.local && ws.projectKind === "git");
  const enhanced = p.local && mode.data?.workspaceEnabled === true;
  const aggregate = enhanced && mode.data?.aggregateCommits === true;
  const agents = useAgents({ hosts: [p.w.hostId], where: a => enhanced && a.workspace.key === p.w.key && !a.background, orderBy: ["updatedAt", "desc"] });
  const rpc = useRpc(sidebarRpc);
  const stats = useQuery({
    queryKey: ["coco-sidebar-diff", p.w.key, cwd, ws.name],
    enabled: aggregate && !p.expanded && p.trailing === "diff",
    queryFn: async () => (await rpc({ items: [{ id: p.w.id, name: ws.name, cwd }] })).items[0] ?? null,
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
    identity={icon.data?.identity || ws.project.key} image={icon.data?.image}
    status={ws.indicator} statusLabel={ws.indicatorLabel} taskCount={agents.length}
    expanded={p.expanded} expandable={enhanced} selected={p.active.workspace?.key === p.w.key && !(p.expanded && enhanced && p.child)}
    counts={counts} diffError={aggregate && !p.expanded && !!(stats.error || diff?.error)}
    onToggle={p.toggle} onOpen={() => { void openSidebarWorkspace(p.navigation, p.w); }} actions={{
      moves: p.moves, pinned: !!ws.pinnedAt, pin: async () => { await handle().setPinned(!ws.pinnedAt); },
      copy: () => copyText(cwd), rename: async title => { await handle().setTitle(title || null); },
      archive: async () => { const result = await handle().archive(); if (result.error) throw Error(result.error); },
    }}>
    {enhanced && p.expanded && <AgentsList {...p} agents={agents} aggregate={aggregate && p.trailing === "diff"}/>}
  </SidebarWorkspace>;
}

function AgentsList(p: WorkspaceProps & { agents: readonly AgentRef[]; aggregate: boolean }) {
  const rpc = useRpc(badgesRpc);
  const badges = useQuery({ queryKey: ["flow-sidebar-badges", p.w.hostId], queryFn: () => rpc({}), refetchInterval: 3500, retry: false });
  if (p.agents.length && badges.isLoading) return <SidebarAgentNotice>读取 Flow 任务…</SidebarAgentNotice>;
  return <>
    {badges.error && <SidebarAgentNotice warning>Flow 状态暂不可用</SidebarAgentNotice>}
    {p.agents.map((a, i) => <AgentRow key={a.key} {...p} reference={a} last={i === p.agents.length - 1}
      badge={badges.data?.find(b => b.workspace === p.w.id && b.agent === a.id)}/>)}
    {!p.agents.length && <SidebarAgentNotice>暂无会话</SidebarAgentNotice>}
  </>;
}

function AgentRow(p: WorkspaceProps & { reference: AgentRef; badge?: Badge; aggregate: boolean; last: boolean }) {
  const agent = useAgent(p.reference), b = p.badge;
  const [errorText, setErrorText] = useState("");
  const { query } = useAgentChanges({ agentId: p.reference.id, workspaceId: p.w.id }, p.aggregate);
  if (!agent) return null;
  const permission = agent.attentionReason === "permission", error = agent.status === "error" || agent.attentionReason === "error";
  const phase: RowStatus = b ? ({ done: "done", blocked: "needs_input", running: "running", pending: "pending" } as const)[b.phase] :
    agent.status === "running" || agent.status === "initializing" ? "running" : agent.status === "closed" ? "done" : "idle";
  const state = permission ? "需要输入" : error ? "出错" : b ? phaseLabels[b.phase] : statuses[agent.status];
  const data = p.aggregate ? query.data : null;
  function show(view: "records" | "chat") {
    setErrorText("");
    void openSidebarConversation(p.navigation, p.client, p.w, p.reference, b?.run, view, p.active)
      .catch(e => setErrorText(e instanceof Error ? e.message : String(e)));
  }
  return <><SidebarAgent name={b?.node || agent.title || agent.id} tag={b?.tag} round={b?.round} last={p.last}
    state={state} status={permission ? "needs_input" : error ? "failed" : phase} selected={p.child === p.reference.id}
    counts={data && sidebarChangeCounts(data)}
    onOpen={() => show("records")} onRun={b ? () => show("chat") : undefined}/>
    {!!errorText && <SidebarAgentNotice warning>{errorText}</SidebarAgentNotice>}</>;
}
