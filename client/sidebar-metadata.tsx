import { Fragment } from "react";
import { Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { PaseoWorkspace } from "@getpaseo/client";
import type { SidebarDisplay } from "./sidebar-display";
import type { SidebarIcon, SidebarIconName } from "./sidebar-status";
import { hostForeground, hostGlyph, type HostBadge } from "./host-appearance";
import { tr } from "./i18n";

export type ServiceSummary = { name: string; health: "healthy" | "unhealthy" | null };
export type WorkspaceMetadata = {
  branch?: string | null; project: string; host?: HostBadge; service?: ServiceSummary | null;
  request?: { number: number; merged: boolean; closed: boolean }; ci?: { state: "passed" | "failed" | "running"; label: string };
};

export function forgeMetadata(runtime: PaseoWorkspace["githubRuntime"]): Pick<WorkspaceMetadata, "request" | "ci"> {
  const pr = runtime?.pullRequest;
  if (!pr) return {};
  const number = pr.number ?? Number(pr.url.match(/\/(?:pull|pulls|merge_requests)\/(\d+)(?:[/?#]|$)/)?.[1]);
  const request = number > 0 ? { number, merged: pr.isMerged || pr.state.toLowerCase() === "merged", closed: pr.state.toLowerCase() === "closed" } : undefined;
  const checks = pr.checks ?? [];
  const failed = checks.length ? checks.some(c => c.status === "failure") : pr.checksStatus === "failure";
  const pending = checks.length ? checks.some(c => c.status === "pending") : pr.checksStatus === "pending";
  if (!checks.length && (!pr.checksStatus || pr.checksStatus === "none")) return { request };
  const completed = checks.filter(c => c.status !== "pending").length;
  return { request, ci: failed ? { state: "failed", label: tr("检查失败") } : pending ?
    { state: "running", label: checks.length ? completed + "/" + checks.length : tr("检查中") } : { state: "passed", label: tr("检查通过") } };
}

export function WorkspaceMetaLine({ data, display, inProject, colors, dark, size, Icon }: {
  data: WorkspaceMetadata; display: SidebarDisplay; inProject: boolean; colors: PluginTheme["colors"]; dark: boolean; size: number; Icon: SidebarIcon;
}) {
  const muted = colors.foregroundMuted;
  const items: { key: string; icon: SidebarIconName; text?: string; color: string; iconOnly?: boolean }[] = [];
  if (display.branch && display.title !== "branch" && data.branch) items.push({ key: "GitBranch", icon: "GitBranch", text: data.branch, color: muted });
  if (display.project && !inProject) items.push({ key: "Folder", icon: "Folder", text: data.project, color: muted });
  if (display.host && data.host && data.host.appearance?.badgeDisplay !== "hidden") {
    items.push({ key: "Server", icon: hostGlyph(data.host), text: data.host.label, iconOnly: data.host.appearance?.badgeDisplay === "icon",
      color: hostForeground(data.host.appearance, dark, muted) });
  }
  if (display.changeRequest && data.request) items.push({ key: "request", icon: data.request.merged ? "GitMerge" : "GitPullRequest",
    text: "#" + data.request.number, color: data.request.closed ? muted : colors.accent });
  if (display.checks !== "none" && data.ci) items.push({ key: "checks", icon: data.ci.state === "passed" ? "CircleCheck" : data.ci.state === "failed" ? "CircleX" : "CircleDot",
    text: data.ci.label, iconOnly: display.checks === "icon", color: data.ci.state === "failed" ? colors.statusDanger : data.ci.state === "passed" ? colors.statusSuccess : muted });
  if (display.services && data.service) items.push({ key: "Globe", icon: "Globe", text: data.service.name,
    color: data.service.health === "unhealthy" ? colors.statusDanger : colors.statusSuccess });
  const label = { fontSize: size, lineHeight: size + 4, minWidth: 0, flexShrink: 1 };
  if (!items.length) return null;
  return <View testID="coco-workspace-meta" style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, minWidth: 0, overflow: "hidden" }}>
    {items.map(({ key, icon, text, color, iconOnly }, i) =>
      <Fragment key={key}>
        {i > 0 && <Text accessible={false} style={{ ...label, flexShrink: 0, color: muted, opacity: 0.7 }}>·</Text>}
        <View testID={"coco-meta-" + key} accessible={iconOnly} accessibilityLabel={iconOnly ? text : undefined} style={{ flexDirection: "row", alignItems: "center", minWidth: 12, gap: 3, flexShrink: key === "Server" ? 100 : 1 }}>
          <View style={{ width: 12, flexShrink: 0 }}><Icon name={icon} size={12} color={color}/></View>
          {!iconOnly && <Text numberOfLines={1} ellipsizeMode="tail" style={{ ...label, color }}>{text}</Text>}
        </View>
      </Fragment>)}
  </View>;
}
