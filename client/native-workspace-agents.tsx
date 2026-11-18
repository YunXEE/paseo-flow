import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAgent, useAgents, useRpc, type AgentRef, type PluginClientContext, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { badgesRpc, type Badge } from "../shared/flow";
import { agentStatuses, sidebarAction } from "./flow-sidebar";
import { phaseLabels, type Colors } from "./flow-ui";
import { watchNativeWorkspaceRows, type NativeWorkspaceBranch } from "./native-workspace-tree";

type Props = PluginSidebarItemProps & { client: PluginClientContext };

export function NativeWorkspaceAgents({ host, layout, theme, client }: Props) {
  const [branches, setBranches] = useState<NativeWorkspaceBranch[]>([]);
  const rpc = useRpc(badgesRpc);
  useEffect(() => {
    if (layout.platform !== "web" || typeof document === "undefined") return;
    return watchNativeWorkspaceRows(host.id, theme.colors.foregroundMuted, setBranches);
  }, [host.id, layout.platform, theme.colors.foregroundMuted]);
  const badges = useQuery({ queryKey: ["flow-sidebar-badges", host.id], queryFn: () => rpc({}),
    enabled: branches.length > 0, refetchInterval: 3500, retry: false });
  return <>{branches.map(branch => <WorkspaceChildren key={branch.list.id} branch={branch} host={host.id}
    colors={theme.colors} client={client} badges={badges.data?.filter(b => b.workspace === branch.id)}/>)}</>;
}

function WorkspaceChildren({ branch, host, colors, client, badges }: {
  branch: NativeWorkspaceBranch; host: string; colors: Colors; client: PluginClientContext; badges?: Badge[];
}) {
  const agents = useAgents({ hosts: [host], where: agent => agent.workspace.id === branch.id && !agent.background, orderBy: ["updatedAt", "desc"] });
  useLayoutEffect(() => {
    if (agents.length) return;
    const empty = branch.list.ownerDocument.createElement("span");
    empty.style.cssText = "font-size:12px;padding:5px 8px";
    empty.style.color = colors.foregroundMuted;
    empty.textContent = "暂无会话";
    branch.list.appendChild(empty);
    return () => empty.remove();
  }, [branch.list, agents.length, colors.foregroundMuted]);
  // Preserve keyboard order when an updated conversation moves up in the host's directory.
  useLayoutEffect(() => {
    const buttons = new Map(Array.from(branch.list.children).map(element => [element.getAttribute("data-agent-id"), element]));
    agents.forEach((agent, index) => {
      const button = buttons.get(agent.id);
      if (button && branch.list.children[index] !== button) branch.list.insertBefore(button, branch.list.children[index] ?? null);
    });
  }, [branch.list, agents]);
  return <>{agents.map(ref => <NativeAgentButton key={ref.key} agentRef={ref} list={branch.list}
    badge={badges?.find(b => b.agent === ref.id)} colors={colors} client={client}/>)}</>;
}

function NativeAgentButton({ agentRef, list, badge, colors, client }: {
  agentRef: AgentRef; list: HTMLElement; badge?: Badge; colors: Colors; client: PluginClientContext;
}) {
  const agent = useAgent(agentRef), button = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const element = list.ownerDocument.createElement("button");
    element.type = "button";
    element.dataset.agentId = agentRef.id;
    element.style.cssText = "display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;width:100%;padding:5px 8px;text-align:start;white-space:pre-line;overflow-wrap:anywhere;font:inherit;font-size:12px;line-height:1.45;background:transparent;border:0;border-inline-start:2px solid;cursor:pointer";
    element.onclick = async event => {
      event.stopPropagation();
      try {
        const composer = client.composers({ agentId: agentRef.id })[0];
        if (!composer) throw new Error("会话当前不可用");
        await composer.focus();
      } catch {
        if (element.isConnected) element.textContent = element.getAttribute("aria-label") + " · 未能打开，点此重试";
      }
    };
    list.appendChild(element);
    button.current = element;
    return () => { button.current = null; element.remove(); };
  }, [agentRef.id, client, list]);
  useLayoutEffect(() => {
    if (!button.current || !agent) return;
    const action = sidebarAction(agent.attentionReason, badge);
    const name = badge ? badge.tag + " · 第 " + badge.round + " 轮\n" + badge.node : agent.title || agent.id;
    const detail = badge ? phaseLabels[badge.phase] : agentStatuses[agent.status];
    const label = [name, detail, action].filter(Boolean).join(" · ");
    button.current.textContent = label;
    button.current.setAttribute("aria-label", label);
    button.current.title = label;
    button.current.style.color = action ? colors.statusWarning : colors.foreground;
    button.current.style.borderColor = action ? colors.statusWarning : badge ? colors.accent : colors.border;
  }, [agent, badge, colors, client, list]);
  return null;
}
