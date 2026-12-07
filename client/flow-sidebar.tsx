import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Text, View } from "react-native";
import { skipToken, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon, copyText } from "@getpaseo/plugin/client/ui";
import { getPaseoClient, useAgent, useAgents, useHosts, useProjects, useRpc, useWorkspace, useWorkspaces,
  type AgentRef, type PluginClientContext, type PluginSidebarViewProps, type WorkspaceRef } from "@getpaseo/plugin/client";
import type { PaseoWorkspace } from "@getpaseo/client";
import { sidebarRpc } from "../shared/changes";
import { archiveFlowWorkspace, badgesRpc, getRun, type Badge } from "../shared/flow";
import { flowRoomQuery, useFlowUpdates } from "./flow-room-query";
import { useProjectMode } from "./project-mode";
import { installRepositoryExplorer, workspaceChangesPanelId } from "./flow-task-layout";
import { hasPendingSidebarTarget, openLibraryEntry, openSidebarConversation, openSidebarWorkbench, openSidebarWorkspace, pendingSidebarTarget, sidebarAgent, subscribeTaskSelection } from "./flow-task-navigation";
import { SidebarAgent, SidebarAgentNotice, SidebarFrame, SidebarWorkspace } from "./sidebar-rows";
import { sidebarChangeCounts, type DiffCounts } from "./pill-model";
import { useDisplayPreferences, useSidebarStyle } from "./sidebar-settings";
import type { SidebarIcon } from "./sidebar-status";
import { projectIconRpc } from "../shared/project-icon";
import { useAgentChangeSummary } from "./agent-changes";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { useWorkspaceGitRefresh } from "./git-refresh";
import { selectRunningService, useSidebarDirectory } from "./sidebar-services";
import { forgeMetadata } from "./sidebar-metadata";
import { detectedHostKind, useHostAppearances, type HostBadge } from "./host-appearance";
import { projectCatalog, sidebarSections, workspaceOrder, type SidebarDisplay, type SidebarProject } from "./sidebar-display";
import { ProjectImage, SidebarDirectory, type MoveActions } from "./sidebar-directory";
import { readPlacementArtwork, selectProjectArtwork } from "./sidebar-project-icons";
import { useSidebarProjectOpenActions } from "./sidebar-project-open";
import { removeSidebarProject } from "./sidebar-project-remove";
import { hostRpcSources } from "./host-rpc";
import { listWorkspaceAgents, showAgentInSidebar, sidebarAgentState, sidebarFlowState } from "./agents";
import { sidebarAgentInput } from "./sidebar-agent-input";

type Props = PluginSidebarViewProps & { client: PluginClientContext };
type HostCommands = NonNullable<ReturnType<typeof hostRpcSources.getCommands>>;
const subscribeHosts = (listener: () => void) => hostRpcSources.subscribe(listener);
const emptyAgents: readonly AgentRef[] = [];
const expandedByClient = new WeakMap<PluginClientContext, ReadonlySet<string>>();
const iconImages = (results: readonly {data: string | null | undefined}[]) => results.map(result => result.data ?? null);

const SidebarGlyph: SidebarIcon = ({ name, svg, rotate, size, color }) => svg ?
  <View style={{ transform: [{ rotate: (rotate || 0) + "deg" }] }}><Icon icon={{ svg }} size={size} color={color}/></View> :
  <Icon name={name || "Circle"} color={color} size={size}/>;

function createActiveSelection(initial: Props["active"]) {
  const listeners = new Set<() => void>();
  return {
    current: initial,
    set(value: Props["active"]) {
      if (this.current.workspace?.key === value.workspace?.key && this.current.agent?.key === value.agent?.key) return;
      this.current = value;
      listeners.forEach(listener => listener());
    },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
type ActiveSelection = ReturnType<typeof createActiveSelection>;

export function FlowSidebar({active, ...props}: Props) {
  const [selection] = useState(() => createActiveSelection(active));
  useLayoutEffect(() => { selection.set(active); }, [selection, active]);
  return <WorkspaceDirectory {...props} active={selection}/>;
}

function ActiveRepositoryExplorer({active,host,client}: {active:ActiveSelection; host:string | null; client:PluginClientContext}) {
  const workspace = useSyncExternalStore(active.subscribe, () => active.current.workspace);
  return workspace ? <RepositoryExplorer workspace={workspace} host={host} client={client}/> : null;
}

function RepositoryExplorer({workspace,host,client}: {workspace:WorkspaceRef; host:string | null; client:PluginClientContext}) {
  const cwd = useWorkspace(workspace, w => w.directory) ?? "";
  const installed = useSyncExternalStore(subscribeHosts, () => hostRpcSources.getCommands(workspace.hostId));
  const owner = installed ?? (workspace.hostId === host ? client : null);
  const mode = useProjectMode(workspace.hostId, cwd, workspace.id, !!owner, owner).data;
  useEffect(() => {
    if (!owner || !mode || (!mode.repositoryEnabled && mode.preference !== "native")) return;
    return installRepositoryExplorer(workspace, mode.repositoryEnabled ? mode.aggregateCommits : null, () =>
      owner.openPanel(workspaceChangesPanelId, { workspaceId:workspace.id, location:"explorer" }), owner.workspaceLayout?.(workspace.id));
  }, [workspace,owner,mode?.repositoryEnabled,mode?.aggregateCommits,mode?.preference]);
  return null;
}

const WorkspaceDirectory = memo(function WorkspaceDirectory(p: Omit<Props, "active"> & {active: ActiveSelection}) {
  const active = p.active;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => {
    const saved = expandedByClient.get(p.client);
    if (saved) return saved;
    const { workspace, agent } = active.current;
    const childWasSelected = workspace && agent && sidebarAgent(workspace.hostId, workspace.id) === agent.id;
    return new Set(childWasSelected ? [workspace.key] : []);
  });
  useLayoutEffect(() => { expandedByClient.set(p.client, expanded); }, [p.client, expanded]);
  const [host, setHost] = useState<string | null>(null);
  const tileIntent = useRef<TileIntent | null>(null);
  const hosts = useHosts();
  const directories = useSidebarDirectory(hosts);
  const preferences = useDisplayPreferences();
  const { display, onDisplay } = preferences;
  // Project artwork can depend on the selected host, but a conversation switch on that host
  // only needs to update the old and new workspace rows.
  const currentHost = useSyncExternalStore(active.subscribe, () => active.current.workspace?.hostId);
  useEffect(() => {
    let mounted = true;
    void p.client.paseo.hosts.list().then(({ self }) => { if (mounted) setHost(self.serverId); }, () => { if (mounted) setHost(""); });
    return () => { mounted = false; };
  }, [p.client]);
  const { style, settings: styleSettings } = useSidebarStyle();
  const projectGroups = useProjects({ groupBy: project => ({ key: project.ref.key, title: project.displayName }) });
  const refs = useMemo(() => new Map(projectGroups.flatMap(g => g.items.map(ref => [ref.key, ref] as const))), [projectGroups]);
  const projects = useMemo(() => projectCatalog(projectGroups.flatMap(g => g.items.map(ref => {
    const record = directories[ref.hostId]?.projects[ref.id];
    return { key: ref.key, hostId: ref.hostId, identity: record?.projectKey, name: g.title || record?.projectDisplayName || ref.id, customName: record?.projectCustomName };
  }))), [projectGroups, directories]);
  const byPlacement = useMemo(() => new Map(projects.flatMap(project => project.placements.map(p => [p.key, project] as const))), [projects]);
  const iconsRpc = useRpc(projectIconRpc), cache = useQueryClient();
  useEffect(() => hostRpcSources.subscribe(id => { void cache.invalidateQueries({queryKey:["coco-project-icon", id]}); }), [cache]);
  const iconTargets = useMemo(() => [...refs.values()].map(ref => ({ ref, record: directories[ref.hostId]?.projects[ref.id] })), [refs, directories]);
  const appearances = useHostAppearances();
  const hostInfo = useMemo(() => new Map(hosts.map(host => [host.serverId, {
    label: host.label, appearance: appearances.get(host.serverId), machineKind: detectedHostKind(host.serverId),
  }])), [hosts, appearances]);
  const online = useMemo(() => new Set(hosts.filter(h => h.status === "online").map(h => h.serverId)), [hosts]);
  const images = useQueries({ combine: iconImages, queries: iconTargets.map(({ref, record}) => ({
    queryKey: ["coco-project-icon", ref.hostId, ref.id, record?.projectIconRevision ?? record?.projectCustomIconRevision],
    enabled: online.has(ref.hostId) && !!record,
    queryFn: () => readPlacementArtwork(ref, record?.projectIconRevision, async project => (await iconsRpc({host:ref.hostId, project})).image),
    staleTime: 300000, retry: 1,
  })) });
  const artworks = useMemo(() => new Map(iconTargets.map(({ref, record}, i) => [ref.key, {
    identity: JSON.stringify([ref.hostId, ref.id]), custom: !!record?.projectCustomIconRevision, image: images[i],
  }])), [iconTargets, images]);
  const byProject = useWorkspaces({ where: w => !w.archivingAt && (display.background || !w.background), groupBy: w => w.project.key });
  const orderBy = useMemo(() => workspaceOrder({ sort: display.sort, grouping: display.grouping }), [display.sort, display.grouping]);
  // Each SDK group preserves the global order of native workspace snapshots, across hosts.
  const ordered = useWorkspaces({ orderBy, groupBy: w => [w.indicator, w.pinnedAt ? "pinned" : "regular"] });
  const conversations = useAgents({ where: showAgentInSidebar, groupBy: agent => agent.workspace.key, orderBy: ["createdAt", "asc"] });
  const agentsByWorkspace = useMemo(() => new Map(conversations.map(group => [group.key, group.items])), [conversations]);
  const workspaces = useMemo(() => new Map(byProject.flatMap(g => g.items.map(w => [w.key, w] as const))), [byProject]);
  const rows = useMemo(() => {
    const positions = new Map<string, { rank: number; pinned: boolean }>();
    const indicators = new Map<string, WorkspaceIndicator>();
    for (const group of ordered) {
      if (group.key === "pinned" || group.key === "regular") {
        group.items.forEach((w, rank) => positions.set(w.key, { rank, pinned: group.key === "pinned" }));
      } else {
        for (const w of group.items) indicators.set(w.key, group.key as WorkspaceIndicator);
      }
    }
    return byProject.flatMap(group => group.items.map(w => ({
      key: w.key, name: w.id, placement: group.key, hostId: w.hostId,
      status: indicators.get(w.key) ?? "done", position: positions.get(w.key),
    })));
  }, [byProject, ordered]);
  const sections = useMemo(() => sidebarSections(projects, rows, display), [projects, rows, display]);
  const openProjectActions = useSidebarProjectOpenActions();
  const target = (project: SidebarProject) => {
    const available = project.placements.filter(x => online.has(x.hostId));
    const chosen = available.find(x => x.hostId === currentHost) || available.find(x => x.hostId === host) || available[0];
    return chosen ? refs.get(chosen.key) : undefined;
  };
  const c = p.theme.colors;
  const renderIcon = (project: SidebarProject, size?: number) => {
    const full = byPlacement.get(project.placements[0].key) ?? project;
    return <ProjectImage name={project.name} {...selectProjectArtwork(full, artworks, target(project)?.hostId)} size={size}/>;
  };
  const expand = useCallback((key: string, open?: boolean) => {
    setExpanded(previous => {
      const shouldOpen = open ?? !previous.has(key);
      if (shouldOpen === previous.has(key)) return previous;
      const next = new Set(previous);
      if (shouldOpen) next.add(key); else next.delete(key);
      return next;
    });
  }, []);
  return <SidebarFrame colors={c} Icon={SidebarGlyph} style={style} compact={p.layout.compact}
    {...preferences}
    projects={projects} hosts={hosts.map(h => ({ key: h.serverId, name: h.label, online: h.status === "online" }))} renderProjectIcon={renderIcon}
    onWorkbench={() => {
      tileIntent.current = null;
      const current = active.current.workspace;
      const owner = current && online.has(current.hostId) ? hostRpcSources.getCommands(current.hostId) ?? (current.hostId === host ? p.client : undefined) : undefined;
      openSidebarWorkbench(p.client, current, owner);
      p.dismiss();
    }}
    onPluginSettings={() => { tileIntent.current = null; p.client.openSettings("project-settings"); p.dismiss(); }}
    onSettings={() => { tileIntent.current = null; p.client.openScreen({ screenId: "sidebar-style" }); p.dismiss(); }}>
    {p.layout.platform === "web" && !p.layout.compact && typeof document !== "undefined" &&
      <ActiveRepositoryExplorer active={active} host={host} client={p.client}/>}
    {(preferences.busy && !preferences.error) || styleSettings.status === "loading" ? <Text style={{ padding: 12, color: c.foregroundMuted }}>正在读取侧栏偏好…</Text> :
    <SidebarDirectory sections={sections} onDisplay={onDisplay}
      renderIcon={renderIcon}
      projectActions={project => {
        // Each section already contains exactly the placements included by the host filter.
        const targets = project.placements.map(placement => {
          const ref = refs.get(placement.key)!;
          return { hostId: ref.hostId, projectId: ref.id, label: hostInfo.get(ref.hostId)?.label || ref.hostId };
        });
        return {
          ...openProjectActions(localHost => {
            const local = targets.find(t => t.hostId === localHost);
            return local ? directories[localHost]?.projects[local.projectId]?.projectRootPath ?? "" : "";
          }),
          scope: targets.map(t => t.label).join("、"),
          remove: () => removeSidebarProject(targets),
        };
      }}
      onCreate={project => { const ref = target(project); return ref ? () => { tileIntent.current = null; p.navigation.openProject(ref); } : undefined; }}
      renderRow={(row, inProject, moves) => {
        const w = workspaces.get(row.key)!;
        const project = byPlacement.get(row.placement);
        const art = project && selectProjectArtwork(project, artworks, w.hostId);
        return <WorkspaceRow client={p.client} navigation={p.navigation} compact={p.layout.compact} active={active}
          w={w} inProject={inProject} moves={moves} trailing={display.trailing} local={w.hostId === host} identifyingHost={host === null} online={online.has(w.hostId)}
          artworkIdentity={art?.identity} image={art?.image}
          tileIntent={tileIntent} agents={agentsByWorkspace.get(w.key) ?? emptyAgents} expanded={expanded.has(w.key)} expand={expand}
          hostBadge={hostInfo.get(w.hostId)} raw={directories[w.hostId]?.rows[w.id]}/>;
      }}/>}
  </SidebarFrame>;
});


type TileIntent = { target: string; workspace?: string; agent?: string };
function sidebarWorkspace(w: PluginWorkspaceSnapshot) {
  return { name: w.name, title: w.title, cwd: w.directory || w.projectRootPath, projectKind: w.projectKind,
    projectId: w.projectId, projectDisplayName: w.projectDisplayName, branch: w.branch, pinnedAt: w.pinnedAt,
    statusEnteredAt: w.statusEnteredAt, indicator: w.indicator, indicatorLabel: w.indicatorLabel,
    added: w.diffStat?.additions, deleted: w.diffStat?.deletions };
}
type WorkspaceProps = Pick<Props,"client" | "navigation"> & { active: ActiveSelection; compact: boolean; isCurrent: boolean;
  w: WorkspaceRef; tileIntent: RefObject<TileIntent | null>; artworkIdentity?: string; image?: string | null; child?: string | null; opening?: string | null;
  agents: readonly AgentRef[]; expanded: boolean; expand: (key:string, open?: boolean) => void; hostBadge?: HostBadge; raw?: PaseoWorkspace;
  inProject: boolean; moves?: MoveActions; trailing: SidebarDisplay["trailing"] };
const WorkspaceRow = memo(function WorkspaceRow(p: Omit<WorkspaceProps,"isCurrent"> & { local: boolean; online: boolean; identifyingHost: boolean }) {
  const ws = useWorkspace(p.w, sidebarWorkspace);
  const native = useSyncExternalStore(p.active.subscribe, () =>
    p.active.current.workspace?.key === p.w.key ? p.active.current.agent?.id ?? null : undefined);
  const selected = useSyncExternalStore(subscribeTaskSelection, () => {
    if (native === undefined || hasPendingSidebarTarget()) return undefined;
    return native && sidebarAgent(p.w.hostId, p.w.id) === native ? native : null;
  });
  const opening = useSyncExternalStore(subscribeTaskSelection, () => pendingSidebarTarget(p.w.hostId, p.w.id));
  const destination = opening === undefined ? selected : opening;
  const installed = useSyncExternalStore(subscribeHosts, () => hostRpcSources.getCommands(p.w.hostId));
  const owner = p.online ? installed ?? (p.local ? p.client : undefined) : undefined;
  return ws ? <WorkspaceEntry {...p} child={destination} opening={opening} isCurrent={destination !== undefined} ws={ws} owner={owner}/> : null;
});

function WorkspaceEntry(p: WorkspaceProps & { ws: ReturnType<typeof sidebarWorkspace>; online: boolean; identifyingHost: boolean; owner?: HostCommands }) {
  const { ws } = p, cwd = ws.cwd;
  const {ref,visible}=useFlowVisibility<View>();
  const owner = p.owner;
  const [navigationError, setNavigationError] = useState("");
  const [badgeError, setBadgeError] = useState(false);
  const openWorkspace = useCallback(() => {
    setNavigationError("");
    void openSidebarWorkspace(p.navigation, p.w, p.compact, owner).catch(error =>
      setNavigationError(error instanceof Error ? error.message : String(error)));
  }, [p.navigation, p.w, p.compact, owner]);
  const mode = useProjectMode(p.w.hostId, cwd, p.w.id, !!owner && (ws.projectKind === "git" || p.agents.length > 0), owner ?? null);
  const enhanced = p.online && mode.data?.workspaceEnabled === true;
  const checkingMode = p.online && (p.identifyingHost || !!owner) && !!cwd && mode.isPending;
  const expandable = p.agents.length > 0 && enhanced;
  const checkingChildren = p.agents.length > 0 && checkingMode;
  const treeOpen = expandable && p.expanded;
  // A cold host may show the same tile before it knows whether the workspace has a tree.
  // Resolve that first click once, unless the user has already chosen another destination.
  useEffect(() => {
    const intent = p.tileIntent.current;
    if (intent?.target !== p.w.key || checkingChildren) return;
    p.tileIntent.current = null;
    if (!expandable && intent.workspace === p.active.current.workspace?.key && intent.agent === p.active.current.agent?.key) {
      p.expand(p.w.key, false);
      openWorkspace();
    }
  }, [p.tileIntent, p.w.key, p.active, p.expand, checkingChildren, expandable, openWorkspace]);
  const aggregate = !!owner && enhanced && mode.data?.aggregateCommits === true;
  const showStats=visible && aggregate && p.trailing==="diff";
  const gitInterval=useWorkspaceGitRefresh(p.w.hostId,p.w,showStats,15000);
  const stats = useQuery({
    queryKey: ["coco-sidebar-diff", p.w.hostId, p.w.id, cwd, ws.name],
    enabled: showStats && !treeOpen,
    queryFn: owner ? async () => (await owner.rpc(sidebarRpc, { items: [{ id: p.w.id, name: ws.name, cwd }] })).items[0] ?? null : skipToken,
    refetchInterval: showStats ? gitInterval : false, staleTime: 10000, retry: false,
  });
  let counts: DiffCounts | null = ws.projectKind === "git" && ws.added != null ? { added: ws.added, deleted: ws.deleted ?? 0 } : null;
  const diff = stats.data;
  if (aggregate) counts = diff && !diff.error ? { added: diff.codeAdded, deleted: diff.codeDeleted, binary: diff.binaryFiles, commits: diff.unpushed } : null;
  const handle = () => p.client.paseo.workspaces.ref(p.w);
  return <SidebarWorkspace visibilityRef={ref} name={ws.title || ws.name}
    metadata={{ project: ws.projectDisplayName, branch: ws.projectKind === "git" ? ws.branch : null,
      host: p.hostBadge,
      service: p.raw && selectRunningService(p.raw.scripts), ...forgeMetadata(p.raw?.githubRuntime ?? null) }}
    inProject={p.inProject} timestamp={ws.statusEnteredAt}
    identity={p.artworkIdentity || JSON.stringify([p.w.hostId, ws.projectId])} image={p.image}
    status={ws.indicator} statusLabel={ws.indicatorLabel} taskCount={enhanced ? p.agents.length : undefined}
    expanded={p.expanded} expandable={expandable} checkingChildren={checkingChildren ? p.agents.length : 0}
    selected={p.isCurrent && !(treeOpen && p.child)} opening={p.opening === null} navigationError={navigationError} badgeError={treeOpen && badgeError}
    counts={counts} diffError={aggregate && !treeOpen && !!(stats.error || diff?.error)}
    onToggle={() => {
      p.tileIntent.current = checkingChildren && !p.expanded ? { target: p.w.key, workspace: p.active.current.workspace?.key, agent: p.active.current.agent?.key } : null;
      p.expand(p.w.key);
    }} onOpen={() => {
      p.tileIntent.current = null;
      openWorkspace();
      if (!p.expanded && (enhanced || checkingChildren)) p.expand(p.w.key, true);
    }} actions={{
      moves: p.moves, pinned: !!ws.pinnedAt, pin: async () => { await handle().setPinned(!ws.pinnedAt); },
      copy: () => copyText(cwd), rename: async title => { await handle().setTitle(title || null); },
      archive: async () => {
        const commands=hostRpcSources.getCommands(p.w.hostId)??owner;
        if(commands){await commands.rpc(archiveFlowWorkspace,{workspace:p.w.id});return;}
        // A remote host can have native workspaces even when its plugin is absent or still loading.
        const api=getPaseoClient(p.w.hostId);
        const members=await listWorkspaceAgents(options=>api.agents.list(options),p.w.id);
        if(members.some(a=>a.flowRun))throw Error("请先连接此主机的 Flow 插件，以便核对交付。");
        const result=await handle().archive();
        if(result.error)throw Error(result.error);
      },
    }}>
    {treeOpen && <AgentsList {...p} owner={owner} visible={visible} aggregate={showStats} gitInterval={gitInterval} onBadgeError={setBadgeError}/>}
  </SidebarWorkspace>;
}

function AgentsList(p: WorkspaceProps & { ws: ReturnType<typeof sidebarWorkspace>; owner?: HostCommands; visible:boolean; aggregate: boolean; gitInterval:number; onBadgeError: (error:boolean) => void }) {
  const owner = p.owner;
  const live = useFlowUpdates(owner&&p.visible?[p.w.hostId]:[]).has(p.w.hostId);
  const badges = useQuery({ queryKey: ["flow-sidebar-badges", p.w.hostId], queryFn: owner ? () => owner.rpc(badgesRpc, {}) : skipToken,
    enabled: !!owner&&p.visible, refetchInterval: !p.visible||live ? false : 3500, retry: false });
  const badgeError = !!badges.error;
  useEffect(() => { p.onBadgeError(badgeError); }, [p.onBadgeError, badgeError]);
  const byAgent = useMemo(() => {
    const index = new Map<string, Badge>();
    for (const badge of badges.data ?? []) {
      if (badge.workspace === p.w.id && !index.has(badge.agent)) index.set(badge.agent, badge);
    }
    return index;
  }, [badges.data, p.w.id]);
  return <>
    {p.agents.map((a, i) => <AgentRow key={a.key} {...p} reference={a} last={i === p.agents.length - 1}
      badge={byAgent.get(a.id)} badgesLoaded={badges.data !== undefined}/>)}
  </>;
}

function AgentRow(p: WorkspaceProps & { ws: ReturnType<typeof sidebarWorkspace>; owner?: HostCommands; reference: AgentRef; badge?: Badge; badgesLoaded: boolean; aggregate: boolean; last: boolean; gitInterval:number }) {
  const agent = useAgent(p.reference, a => ({ id: a.id, title: a.title, cwd: a.cwd, status: a.status,
    attentionReason: a.attentionReason, requiresAttention: a.requiresAttention, backgroundWork: a.backgroundWork, run: a.labels["flow.run"] })), b = p.badge;
  const waitingForInput = useSyncExternalStore(sidebarAgentInput.subscribe, () => sidebarAgentInput.has(p.reference.hostId, p.reference.id));
  const cache = useQueryClient();
  const [errorText, setErrorText] = useState("");
  const query = useAgentChangeSummary(p.w.hostId, p.w.id, p.reference.id, agent?.cwd || p.ws.cwd, agent?.title || "", p.ws.name, p.aggregate, p.owner,
    agent?.cwd && agent.cwd!==p.ws.cwd ? 10000 : p.gitInterval);
  if (!agent) return null;
  const data = p.aggregate ? query.data : null;
  function show(view: "records" | "chat") {
    p.tileIntent.current = null;
    setErrorText("");
    if (view === "chat" && b?.originHost) {
      if (hostRpcSources.getCommands(b.originHost)) openLibraryEntry(p.w.hostId, p.owner ?? p.client, b.originHost, {run:b.run, view});
      else setErrorText("Flow 所在主机连接后可打开群聊。");
      return;
    }
    const delivery=b?.nodeId&&b.visit!==undefined?{node:b.nodeId,visit:b.visit}:undefined;
    const run = b?.originHost ? undefined : b?.run ?? (!p.badgesLoaded ? agent?.run : undefined);
    const owner = p.owner;
    // The native agent is already known. Only the extra Flow panel needs commands from its owning host.
    void openSidebarConversation(p.navigation, owner, p.w, p.reference, owner ? run : undefined, view, p.active.current, delivery, p.compact,
      owner ? id => { void cache.prefetchQuery(flowRoomQuery(p.w.hostId, id, () => owner.rpc(getRun, { run: id }))); } : undefined)
      .then(notice => { if (notice) setErrorText(notice); else if (run && !p.owner) setErrorText("连接主机上的 Flow 插件后即可查看任务面板。"); })
      .catch(e => setErrorText(e instanceof Error ? e.message : String(e)));
  }
  return <><SidebarAgent name={b?.node || agent.title || agent.id} tag={b?.tag} round={b?.round} last={p.last}
    activity={sidebarAgentState(agent, waitingForInput)} flowState={b && sidebarFlowState(b)}
    selected={p.child === p.reference.id} opening={p.opening === p.reference.id}
    counts={data && sidebarChangeCounts(data)}
    onOpen={() => show("records")} onRun={b ? () => show("chat") : undefined}/>
    {!!errorText && <SidebarAgentNotice warning>{errorText}</SidebarAgentNotice>}</>;
}
