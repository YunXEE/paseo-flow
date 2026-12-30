import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { skipToken, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon as NativeIcon, ProjectIcon, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { getPaseoClient, useAgents, useHosts, useProjects, useWorkspace, useWorkspaces,
  type AgentRef, type PluginClientContext, type PluginSidebarViewProps, type ProjectRef, type WorkspaceRef } from "@getpaseo/plugin/client";
import type { PaseoWorkspace } from "./paseo-types";
import { changesSummaryRpc } from "../shared/changes";
import { archiveFlowWorkspace, badgesRpc, getRun, listFlows, type Badge, type RunSummary } from "../shared/flow";
import { navigatorName } from "../shared/flow-navigator";
import { navigatorTitle, shownWorkspaceTitle } from "../shared/flow-title";
import { requireWorkspaceArchive } from "../shared/workspace-archive";
import { currentRelay } from "./relay-sessions";
import { flowRoomQuery, useFlowUpdates } from "./flow-room-query";
import { watchNativeExplorer } from "./flow-native-layout";
import { rememberedKeys } from "./web";
import { hasPendingSidebarTarget, openSidebarConversation, openSidebarWorkspace, pendingSidebarTarget, subscribeTaskSelection } from "./flow-task-navigation";
import { SidebarFrame, SidebarRunSection, SidebarWorkspace } from "./sidebar-rows";
import type { DiffCounts } from "./pill-model";
import { useDisplayPreferences } from "./sidebar-settings";
import { defaultSidebarStyle } from "./sidebar-style";
import type { RowState, SidebarIcon } from "./sidebar-status";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { useWorkspaceGitRefresh } from "./git-refresh";
import { changesSummaryKey } from "./lfs-pill";
import { selectRunningService, useSidebarDirectory } from "./sidebar-services";
import { forgeMetadata } from "./sidebar-metadata";
import type { HostBadge } from "./host-appearance";
import { projectCatalog, workspaceGroups, type SidebarDisplay, type SidebarProject } from "./sidebar-display";
import { projectTileSize } from "./sidebar-project-tile";
import { hostRpcSources } from "./host-rpc";
import { listWorkspaceAgents, showAgentInSidebar } from "./agents";
import { sidebarRunGroups, type RunGroup, type RunGroupRow, type RunGroupWorkspace } from "./sidebar-runs";
import { navigatorFinding } from "./run-labels";
import navigatorIcon from "./assets/sidebar/navigator.svg";
import { tr, useLocale, trText } from "./i18n";

type Props = PluginSidebarViewProps & { client: PluginClientContext };
type HostCommands = NonNullable<ReturnType<typeof hostRpcSources.getCommands>>;
type Owner = HostCommands | PluginClientContext;
const subscribeHosts = (listener: () => void) => hostRpcSources.subscribe(listener);
const emptyAgents: readonly AgentRef[] = [];
const emptyRuns: readonly RunSummary[] = [];
const emptyBadges: readonly Badge[] = [];
// Folded groups and opened 「显示更多」 survive the sidebar remounting, per client.
const foldsByClient = new WeakMap<PluginClientContext, ReadonlyMap<string, boolean>>();
const moreByClient = new WeakMap<PluginClientContext, ReadonlySet<string>>();
const queryData = <T,>(results: readonly {data: T | undefined; error: unknown}[]) => results.map(result => ({ data: result.data, error: !!result.error }));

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
  useLocale();
  const [selection] = useState(() => createActiveSelection(active));
  useLayoutEffect(() => { selection.set(active); }, [selection, active]);
  return <WorkspaceDirectory {...props} active={selection}/>;
}

// Each workspace's Explorer starts with only Flow 任务, once on this client.
const tidiedExplorers = rememberedKeys(Platform.OS, "paseo-flow:explorer-tidied");
function ActiveExplorer({active,host,client}: {active:ActiveSelection; host:string | null; client:PluginClientContext}) {
  const workspace = useSyncExternalStore(active.subscribe, () => active.current.workspace);
  return workspace ? <WorkspaceExplorer workspace={workspace} host={host} client={client}/> : null;
}

function WorkspaceExplorer({workspace,host,client}: {workspace:WorkspaceRef; host:string | null; client:PluginClientContext}) {
  const installed = useSyncExternalStore(subscribeHosts, () => hostRpcSources.getCommands(workspace.hostId));
  const owner = installed ?? (workspace.hostId === host ? client : null);
  useEffect(() => {
    let layout;
    try { layout = owner?.workspaceLayout?.(workspace.id); } catch { return; }
    if (!layout) return;
    return watchNativeExplorer(layout, { pending: () => !tidiedExplorers.has(workspace.key), done: () => tidiedExplorers.add(workspace.key) });
  }, [workspace,owner]);
  return null;
}

/** The hosts whose Flow plugin answers this sidebar: each connected installation, and this host's own. */
function useFlowOwners(hostIds: readonly string[], self: string | null, client: PluginClientContext) {
  const installed = useSyncExternalStore(subscribeHosts, () => hostIds.map(id => hostRpcSources.getCommands(id) ? "1" : "0").join(""));
  return useMemo(() => hostIds.flatMap(id => {
    const owner: Owner | undefined = hostRpcSources.getCommands(id) ?? (id === self ? client : undefined);
    return owner ? [{ id, owner }] : [];
  }), [hostIds, installed, self, client]);
}

const WorkspaceDirectory = memo(function WorkspaceDirectory(p: Omit<Props, "active"> & {active: ActiveSelection}) {
  useLocale();
  const active = p.active;
  const [host, setHost] = useState<string | null>(null);
  const hosts = useHosts();
  const directories = useSidebarDirectory(hosts);
  const preferences = useDisplayPreferences();
  const { display } = preferences;
  // Project artwork can depend on the selected host, but a conversation switch on that host
  // only needs to update the old and new workspace rows.
  const currentHost = useSyncExternalStore(active.subscribe, () => active.current.workspace?.hostId);
  useEffect(() => {
    let mounted = true;
    void p.client.paseo.hosts.list().then(({ self }) => { if (mounted) setHost(self.serverId); }, () => { if (mounted) setHost(""); });
    return () => { mounted = false; };
  }, [p.client]);
  const projectGroups = useProjects({ groupBy: project => ({ key: project.ref.key, title: project.displayName }) });
  const refs = useMemo(() => new Map(projectGroups.flatMap(g => g.items.map(ref => [ref.key, ref] as const))), [projectGroups]);
  const projects = useMemo(() => projectCatalog(projectGroups.flatMap(g => g.items.map(ref => {
    const record = directories[ref.hostId]?.projects[ref.id];
    return { key: ref.key, hostId: ref.hostId, identity: record?.projectKey, name: g.title || record?.projectDisplayName || ref.id, customName: record?.projectCustomName };
  }))), [projectGroups, directories]);
  const byPlacement = useMemo(() => new Map(projects.flatMap(project => project.placements.map(p => [p.key, project] as const))), [projects]);
  const hostInfo = useMemo(() => new Map<string, HostBadge>(hosts.map(host => [host.serverId, { label: host.label }])), [hosts]);
  const onlineKey = JSON.stringify(hosts.filter(h => h.status === "online").map(h => h.serverId).sort());
  const onlineIds = useMemo(() => JSON.parse(onlineKey) as string[], [onlineKey]);
  const online = useMemo(() => new Set(onlineIds), [onlineIds]);

  // Each SDK group keeps the global order, newest status first: the indicator groups give each row's status,
  // the project groups its placement, and 「all」 its rank.
  const hostFilter = display.hostFilters, projectFilter = display.projectFilters;
  const where = useCallback((w: PluginWorkspaceSnapshot) => !w.archivingAt && (display.background || !w.background)
    && (!hostFilter.length || hostFilter.includes(w.hostId)), [display.background, hostFilter]);
  const listed = useWorkspaces({ where, orderBy: ["statusEnteredAt", "desc"], groupBy: workspaceGroups });
  const conversations = useAgents({ where: showAgentInSidebar, groupBy: agent => agent.workspace.key });
  const agentsByWorkspace = useMemo(() => new Map(conversations.map(group => [group.key, group.items])), [conversations]);
  const { workspaces, entries } = useMemo(() => {
    const status = new Map<string, WorkspaceIndicator>(), placement = new Map<string, string>();
    let all: readonly WorkspaceRef[] = [];
    for (const group of listed) {
      if (group.key === "all") all = group.items;
      else if (group.key.startsWith("project:")) for (const w of group.items) placement.set(w.key, group.key.slice(8));
      else for (const w of group.items) status.set(w.key, group.key as WorkspaceIndicator);
    }
    const selected = new Set(projectFilter.filter(key => projects.some(p => p.key === key)));
    const shown = all.filter(w => !selected.size || selected.has(byPlacement.get(placement.get(w.key) ?? "")?.key ?? ""));
    return {
      workspaces: new Map(shown.map(w => [w.key, { ref: w, placement: placement.get(w.key) }] as const)),
      entries: shown.map((w, order): RunGroupWorkspace => ({ key: w.key, hostId: w.hostId, id: w.id, status: status.get(w.key) ?? "done", order })),
    };
  }, [listed, projectFilter, projects, byPlacement]);

  const owners = useFlowOwners(onlineIds, host, p.client);
  const live = useFlowUpdates(owners.map(o => o.id));
  const badges = useQueries({ combine: queryData<Badge[]>, queries: owners.map(({ id, owner }) => ({
    queryKey: ["flow-sidebar-badges", id], queryFn: () => owner.rpc(badgesRpc, {}),
    refetchInterval: live.has(id) ? false as const : 3500, retry: false,
  })) });
  const indexes = useQueries({ combine: queryData<{ runs: RunSummary[] }>, queries: owners.map(({ id, owner }) => ({
    queryKey: ["flow-index", id, null], queryFn: () => owner.rpc(listFlows, { version: 2 }),
    refetchInterval: live.has(id) ? false as const : 5000, retry: false,
  })) });
  const groups = useMemo(() => sidebarRunGroups(entries,
    owners.map((o, i) => ({ host: o.id, badges: badges[i]?.data ?? emptyBadges })),
    owners.map((o, i) => ({ host: o.id, runs: indexes[i]?.data?.runs ?? emptyRuns })),
    { titleOnly: !projectFilter.length, archive: display.archive }), [entries, owners, badges, indexes, projectFilter.length, display.archive]);
  const unavailable = owners.filter((_, i) => badges[i]?.error).map(o => hostInfo.get(o.id)?.label || o.id);

  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(() => foldsByClient.get(p.client) ?? new Map());
  const [more, setMore] = useState<ReadonlySet<string>>(() => moreByClient.get(p.client) ?? new Set());
  useLayoutEffect(() => { foldsByClient.set(p.client, folds); moreByClient.set(p.client, more); }, [p.client, folds, more]);
  const fold = useCallback((key: string, collapsed: boolean) => setFolds(old => new Map(old).set(key, collapsed)), []);
  const showMore = useCallback((key: string) => setMore(old => {
    const next = new Set(old);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);

  const target = (project: SidebarProject) => {
    const available = project.placements.filter(x => online.has(x.hostId));
    const chosen = available.find(x => x.hostId === currentHost) || available.find(x => x.hostId === host) || available[0];
    return chosen ? refs.get(chosen.key) : undefined;
  };
  const c = p.theme.colors;
  // Paseo's own project icon, from the placement this sidebar would open.
  const renderIcon = (project: SidebarProject, size?: number) => {
    const ref = target(project) ?? refs.get(project.placements[0].key);
    return ref ? <ProjectIcon project={ref} size={size} displayName={project.name}/> : null;
  };
  const renderRow = (row: RunGroupRow) => {
    const listed = workspaces.get(row.key);
    if (!listed) return null;
    const w = listed.ref;
    const agent = row.badge && (agentsByWorkspace.get(w.key) ?? emptyAgents).find(a => a.id === row.badge!.agent);
    return <WorkspaceRow key={w.key} client={p.client} navigation={p.navigation} compact={p.layout.compact} active={active}
      w={w} muted={c.foregroundMuted} trailing={display.trailing} local={w.hostId === host} online={online.has(w.hostId)}
      badge={row.badge} flowState={row.flowState} agent={agent} relay={row.relay} navigator={row.navigator}
      hostBadge={hostInfo.get(w.hostId)} raw={directories[w.hostId]?.rows[w.id]}/>;
  };
  return <SidebarFrame colors={c} Icon={SidebarGlyph} style={defaultSidebarStyle} compact={p.layout.compact}
    {...preferences}
    projects={projects} hosts={hosts.map(h => ({ key: h.serverId, name: h.label, online: h.status === "online" }))} renderProjectIcon={renderIcon}>
    {!p.layout.compact && <ActiveExplorer active={active} host={host} client={p.client}/>}
    {preferences.busy && !preferences.error ? <Text style={{ padding: 12, color: c.foregroundMuted }}>{tr("正在读取侧栏偏好…")}</Text> : <>
      {!!unavailable.length && <Text accessibilityRole="alert" style={{ paddingHorizontal: 12, paddingBottom: 8, fontSize: 12, color: c.statusWarning }}>{tr("Flow 状态暂不可用：{v}",{v:unavailable.join("、")})}</Text>}
      {groups.map(group => <RunGroupSection key={group.key} group={group} active={active}
        collapsed={folds.get(group.key) ?? group.finished} more={more.has(group.key)} fold={fold} showMore={showMore} renderRow={renderRow}/>)}
    </>}
  </SidebarFrame>;
});

/** One group, following the open workspace without redrawing the other groups. */
function RunGroupSection({ group, active, collapsed, more, fold, showMore, renderRow }: {
  group: RunGroup; active: ActiveSelection; collapsed: boolean; more: boolean;
  fold: (key: string, collapsed: boolean) => void; showMore: (key: string) => void; renderRow: (row: RunGroupRow) => ReactNode;
}) {
  // Only the groups holding the old or the new workspace change when the open workspace changes.
  const open = useSyncExternalStore(active.subscribe, () => {
    const key = active.current.workspace?.key;
    return key && group.rows.some(row => row.key === key) ? key : undefined;
  });
  return <SidebarRunSection group={group} active={open} collapsed={collapsed} more={more}
    onFold={value => fold(group.key, value)} onMore={() => showMore(group.key)} renderRow={renderRow}/>;
}

function sidebarWorkspace(w: PluginWorkspaceSnapshot) {
  return { name: w.name, title: w.title, cwd: w.directory || w.projectRootPath, projectKind: w.projectKind,
    projectDisplayName: w.projectDisplayName, branch: w.branch, pinnedAt: w.pinnedAt,
    statusEnteredAt: w.statusEnteredAt, indicator: w.indicator, indicatorLabel: w.indicatorLabel,
    added: w.diffStat?.additions, deleted: w.diffStat?.deletions };
}
type WorkspaceProps = Pick<Props,"client" | "navigation"> & { active: ActiveSelection; compact: boolean;
  w: WorkspaceRef; muted: string; hostBadge?: HostBadge; raw?: PaseoWorkspace;
  trailing: SidebarDisplay["trailing"]; badge?: Badge; flowState?: RowState; agent?: AgentRef; relay?: Badge[]; navigator?: RunGroupRow["navigator"] };
const projectOf = (w: PluginWorkspaceSnapshot) => w.project;
const sameProject = (a: ProjectRef | null, b: ProjectRef | null) => a?.key === b?.key;
const WorkspaceRow = memo(function WorkspaceRow(p: WorkspaceProps & { local: boolean; online: boolean }) {
  useLocale();
  const ws = useWorkspace(p.w, sidebarWorkspace), project = useWorkspace<ProjectRef | null>(p.w, projectOf, sameProject);
  const current = useSyncExternalStore(p.active.subscribe, () => p.active.current.workspace?.key === p.w.key);
  const opening = useSyncExternalStore(subscribeTaskSelection, () => pendingSidebarTarget(p.w.hostId, p.w.id) !== undefined);
  const elsewhere = useSyncExternalStore(subscribeTaskSelection, hasPendingSidebarTarget);
  const installed = useSyncExternalStore(subscribeHosts, () => hostRpcSources.getCommands(p.w.hostId));
  const owner = p.online ? installed ?? (p.local ? p.client : undefined) : undefined;
  return ws ? <WorkspaceEntry {...p} ws={ws} project={project} owner={owner} opening={opening} selected={opening || (current && !elsewhere)}/> : null;
});

/** One workspace. A node's workspace opens with the node's Agent in front and its task in Flow 任务. */
function WorkspaceEntry(p: WorkspaceProps & { ws: ReturnType<typeof sidebarWorkspace>; project: ProjectRef | null; online: boolean; owner?: Owner; opening: boolean; selected: boolean }) {
  const { ws, owner, badge: b, navigator: guide } = p, cwd = ws.cwd;
  const activeAgent = useSyncExternalStore(p.active.subscribe, () =>
    p.relay && p.active.current.workspace?.key === p.w.key ? p.active.current.agent?.id : undefined);
  const shown = p.relay?.find(item => item.agent === activeAgent) ?? (p.relay && currentRelay(p.relay));
  const {ref,visible}=useFlowVisibility<View>();
  const cache = useQueryClient();
  // Opening and archiving report a failure, or what is still missing, as a Paseo toast.
  const toast = useToast();
  const failed = useCallback((message: string) => toast.error(message), [toast]);
  const open = useCallback(() => {
    const fail = (error: unknown) => failed(trText(error instanceof Error ? error.message : String(error)));
    if (!b || !p.agent) { void openSidebarWorkspace(p.navigation, p.w, p.compact, owner).catch(fail); return; }
    // A run that lives on another host opens its records from that host's Flow library.
    const run = b.originHost ? undefined : b.run;
    const delivery = b.nodeId && b.visit !== undefined ? { node: b.nodeId, visit: b.visit } : undefined;
    void openSidebarConversation(p.navigation, owner, p.w, p.agent, owner ? run : undefined, "records", p.active.current, delivery, p.compact,
      owner ? id => { void cache.prefetchQuery(flowRoomQuery(p.w.hostId, id, () => owner.rpc(getRun, { run: id }))); } : undefined)
      .then(notice => {
        const hint = notice ?? (run && !owner ? tr("连接主机上的 Flow 插件后即可查看任务面板。") : "");
        if (hint) toast.show(hint, { variant: "info" });
      }, fail);
  }, [b, p.agent, p.navigation, p.w, p.compact, p.active, owner, cache, failed, toast]);
  // Paseo's own line counts; with 「Git LFS 支持」 on that host, the lines outside LFS and 「B: N」 for the LFS files instead.
  const showLfs = visible && !!owner && p.online && ws.projectKind === "git" && p.trailing === "diff" && !guide;
  const gitInterval = useWorkspaceGitRefresh(p.w.hostId, p.w, showLfs, 15000);
  const changes = useQuery({
    queryKey: changesSummaryKey(p.w.hostId, p.w.id),
    enabled: showLfs,
    queryFn: owner ? () => owner.rpc(changesSummaryRpc, { workspaceId: p.w.id }) : skipToken,
    refetchInterval: showLfs ? gitInterval : false, staleTime: 10000, retry: false,
  });
  const split = changes.data?.enabled ? changes.data : undefined;
  const counts: DiffCounts | null = ws.projectKind !== "git" ? null : split ?
    (split.git.added || split.git.deleted || split.lfs.files ? { added: split.git.added, deleted: split.git.deleted,
      ...(split.lfs.files ? { lfs: split.lfs.files } : {}) } : null) :
    ws.added != null ? { added: ws.added, deleted: ws.deleted ?? 0 } : null;
  const handle = () => p.client.paseo.workspaces.ref(p.w);
  // 领航员 works in the project's own folder. The branch there, its changes and its pull request aren't 领航员's.
  return <SidebarWorkspace visibilityRef={ref}
    name={guide && ws.title === navigatorTitle(guide.run) ? tr(navigatorName) : ws.title ? shownWorkspaceTitle(ws.title, b) : ws.name}
    relay={shown?.relay && p.relay ? tr("接力 {n}/{total}", {n:shown.relay.position,total:p.relay.length}) : undefined}
    metadata={guide ? { project: ws.projectDisplayName, host: p.hostBadge } :
      { project: ws.projectDisplayName, branch: ws.projectKind === "git" ? ws.branch : null,
        host: p.hostBadge,
        service: p.raw && selectRunningService(p.raw.scripts), ...forgeMetadata(p.raw?.githubRuntime ?? null) }}
    timestamp={ws.statusEnteredAt}
    icon={guide?.icon ? <NativeIcon icon={{ svg: navigatorIcon }} size={projectTileSize}/> :
      p.project ? <ProjectIcon project={p.project} size={projectTileSize} displayName={ws.projectDisplayName ?? undefined}/> :
      <Icon name="Folder" size={projectTileSize} color={p.muted}/>}
    status={ws.indicator} statusLabel={ws.indicatorLabel}
    flowState={guide?.checks ? { status: "idle", state: tr("第 {n} 次@@check", { n: guide.checks }) } : p.flowState}
    finding={guide?.status && navigatorFinding(guide.status)}
    expanded={false} expandable={false}
    selected={p.selected} opening={p.opening} onFailure={failed}
    counts={guide ? null : counts}
    onToggle={open} onOpen={open} actions={{
      pinned: !!ws.pinnedAt, pin: async () => { await handle().setPinned(!ws.pinnedAt); },
      copy: cwd ? () => copyText(cwd) : undefined, rename: async title => { await handle().setTitle(title || null); },
      archive: async () => {
        const commands=hostRpcSources.getCommands(p.w.hostId)??owner;
        if(commands){await commands.rpc(archiveFlowWorkspace,{workspace:p.w.id});return;}
        // A remote host can have native workspaces even when its plugin is absent or still loading.
        const api=getPaseoClient(p.w.hostId);
        const members=await listWorkspaceAgents(options=>api.agents.list(options),p.w.id);
        if(members.some(a=>a.flowRun))throw Error(tr("请先连接此主机的 Flow 插件，以便核对交付。"));
        requireWorkspaceArchive(await handle().archive());
      },
    }}/>;
}
