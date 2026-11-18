import { useEffect, useState } from "react";
import { Text } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useAgent, useAgents, useHosts, useRpc, useSettings, useWorkspace, useWorkspaces,
  type AgentRef, type PluginClientContext, type PluginSidebarViewProps, type WorkspaceRef } from "@getpaseo/plugin/client";
import { sidebarRpc } from "../shared/changes";
import { badgesRpc, type Badge } from "../shared/flow";
import { useProjectMode } from "./project-mode";
import { openRun } from "./flow-workbench";
import { phaseLabels } from "./flow-ui";
import { SidebarAgent, SidebarFrame, SidebarGroup, SidebarWorkspace, type DiffCounts, type Grouping } from "./sidebar-rows";
import { defaultSidebarStyle } from "./sidebar-style";
import { sidebarSettings } from "./sidebar-settings";
import { statusLabels } from "./sidebar-status";

type Props = PluginSidebarViewProps & { client: PluginClientContext };
const groupOrder = Object.keys(statusLabels);
const statuses = { initializing: "启动中", running: "运行中", idle: "空闲", error: "出错", closed: "已关闭" };

export function FlowSidebar(p: Props) {
  const [grouping, setGrouping] = useState<Grouping>("status");
  const [expanded, setExpanded] = useState(() => new Set(p.active.workspace ? [p.active.workspace.key] : []));
  const [host, setHost] = useState("");
  const hosts = useHosts();
  useEffect(() => {
    let mounted = true;
    void p.client.paseo.hosts.list().then(({ self }) => { if (mounted) setHost(self.serverId); }, () => {});
    return () => { mounted = false; };
  }, [p.client]);
  const settings = useSettings(sidebarSettings);
  const source = useWorkspaces({
    where: w => !w.background && !w.archivingAt,
    orderBy: (a, b) => (grouping === "status" ? (b.lastPromptAt ?? "").localeCompare(a.lastPromptAt ?? "") : 0)
      || (a.title || a.name).localeCompare(b.title || b.name),
    groupBy: w => grouping === "status" ? { key: w.indicator, title: w.indicatorLabel || statusLabels[w.indicator] } : { key: w.project.key, title: w.projectDisplayName },
  });
  const sections = grouping === "status" ? [...source].sort((a,b) => groupOrder.indexOf(a.key) - groupOrder.indexOf(b.key)) : source;
  const c = p.theme.colors;
  function toggle(key: string) {
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }
  return <SidebarFrame colors={c} Icon={Icon} style={settings.status === "ready" ? settings.values : defaultSidebarStyle} grouping={grouping} onGroup={setGrouping}
    onWorkbench={() => { p.client.openScreen({ screenId: "flow" }); p.dismiss(); }}
    onSettings={() => { p.client.openSettings("sidebar-style"); p.dismiss(); }}>
    {sections.map(section => <SidebarGroup key={section.key} title={section.title ?? section.key} count={section.items.length} status={grouping === "status" ? section.key as WorkspaceIndicator : undefined}>
      {section.items.map(w => <WorkspaceRow key={w.key} {...p} w={w} local={w.hostId === host} expanded={expanded.has(w.key)} toggle={() => toggle(w.key)}
        hostLabel={hosts.length > 1 ? hosts.find(h => h.serverId === w.hostId)?.label : undefined}/>)}
    </SidebarGroup>)}
    {!sections.length && <Text style={{ color: c.foregroundMuted, padding: 12 }}>暂无工作区</Text>}
  </SidebarFrame>;
}

function WorkspaceRow(p: Props & { w: WorkspaceRef; local: boolean; expanded: boolean; toggle: () => void; hostLabel?: string }) {
  const ws = useWorkspace(p.w);
  const cwd = ws?.directory || ws?.projectRootPath || "";
  const mode = useProjectMode(p.w.hostId, cwd, p.w.id, p.local && ws?.projectKind === "git");
  // Plugin RPCs belong to this installation. Other hosts supply their own native diff in the snapshot.
  const enhanced = p.local && mode.isSuccess && mode.data.workspaceEnabled;
  const aggregate = enhanced && mode.data.aggregateCommits;
  const rpc = useRpc(sidebarRpc);
  const stats = useQuery({
    queryKey: ["coco-sidebar-diff", p.w.key, cwd, ws?.name],
    enabled: aggregate,
    queryFn: async () => (await rpc({ items: [{ id: p.w.id, name: ws!.name, cwd }] })).items[0] ?? null,
    refetchInterval: 15000, staleTime: 10000, retry: false,
  });
  if (!ws) return null;
  let counts: DiffCounts | null = ws.projectKind === "git" && ws.diffStat ? { added: ws.diffStat.additions, deleted: ws.diffStat.deletions } : null;
  const diff = stats.data;
  if (aggregate) counts = diff && !diff.error ? { added: diff.codeAdded, deleted: diff.codeDeleted, binary: diff.binaryFiles, commits: diff.unpushed } : null;
  return <SidebarWorkspace name={ws.title || ws.name} detail={[ws.projectDisplayName, ws.branch, p.hostLabel].filter(Boolean).join(" · ")}
    projectName={ws.projectDisplayName} status={ws.indicator} statusLabel={ws.indicatorLabel}
    expanded={p.expanded} expandable={enhanced} selected={p.active.workspace?.key === p.w.key} counts={counts}
    diffError={aggregate && !!(stats.error || diff?.error)}
    onToggle={p.toggle} onOpen={() => p.navigation.openWorkspace(p.w)}>
    {enhanced && p.expanded && <AgentsList {...p}/>}
  </SidebarWorkspace>;
}

function AgentsList(p: Props & { w: WorkspaceRef }) {
  const agents = useAgents({ hosts: [p.w.hostId], where: a => a.workspace.key === p.w.key && !a.background, orderBy: ["updatedAt", "desc"] });
  const rpc = useRpc(badgesRpc);
  const badges = useQuery({ queryKey: ["flow-sidebar-badges", p.w.hostId], queryFn: () => rpc({}), refetchInterval: 3500, retry: false });
  return <>
    {badges.error && <Text style={{ color: p.theme.colors.statusWarning }}>Flow 状态暂不可用</Text>}
    {agents.map(a => <AgentRow key={a.key} {...p} reference={a} badge={badges.data?.find(b => b.workspace === p.w.id && b.agent === a.id)}/>)}
    {!agents.length && <Text style={{ color: p.theme.colors.foregroundMuted, fontSize: 12 }}>暂无会话</Text>}
  </>;
}

function AgentRow(p: Props & { reference: AgentRef; badge?: Badge }) {
  const agent = useAgent(p.reference), b = p.badge;
  if (!agent) return null;
  const permission = agent.attentionReason === "permission";
  const action = permission ? "需授权" : b?.action || (agent.attentionReason === "error" ? "需查看错误" : "");
  const openAgent = () => p.navigation.openAgent(p.reference);
  return <SidebarAgent name={b?.node || agent.title || agent.id} tag={b?.tag} round={b?.round}
    state={b ? phaseLabels[b.phase] : statuses[agent.status]} selected={p.active.agent?.key === p.reference.key}
    action={action} onOpen={openAgent}
    onRun={permission || (action && !b?.action) ? openAgent : b ? () => { openRun(p.client, b.workspace, b.run); p.dismiss(); } : undefined}/>;
}
