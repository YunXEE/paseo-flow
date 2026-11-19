import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, Text, View, type FocusEvent } from "react-native";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import type { SidebarStyle } from "./sidebar-style";
import { groupIcons, statusLabels, StatusDot, WorkspaceStatusMark, type SidebarIcon, type RowStatus } from "./sidebar-status";
import { statusPalette } from "./status-colors";

import { SidebarArtwork } from "./sidebar-artwork";
import { ProjectTile, projectTileSize, sidebarIconGap, workspaceTreeAxis } from "./sidebar-project-tile";
import { WorkspaceMenu, type WorkspaceActions } from "./sidebar-menu";
import { WorkspaceMetaLine, type WorkspaceMetadata } from "./sidebar-metadata";
import { compactCount, type DiffCounts } from "./pill-model";
import { DisplayMenu, type DisplayControl } from "./sidebar-display-menu";
import { formatRowTime, type SidebarDisplay } from "./sidebar-display";

type Colors = PluginTheme["colors"];
const appearance = createContext<{
  c: Colors; style: SidebarStyle; Icon: SidebarIcon; touch: boolean; statusColors: ReturnType<typeof statusPalette>; display: SidebarDisplay;
} | null>(null);
export function useSidebarLook() { return useContext(appearance)!; }

export function SidebarFrame({ colors, style, Icon, onWorkbench, onSettings, children, compact = false, ...control }: DisplayControl & {
  colors: Colors; style: SidebarStyle; compact?: boolean; Icon: SidebarIcon;
  onWorkbench: () => void; onSettings: () => void; children: ReactNode;
}) {
  const c = style.accent ? { ...colors, accent: style.accent } : colors;
  const [menu, setMenu] = useState(false);
  const trigger = useRef<View>(null);
  const close = useCallback(() => { setMenu(false); trigger.current?.focus(); }, []);
  const [touch, setTouch] = useState(Platform.OS !== "web");
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const media = globalThis.matchMedia?.("(hover: none) and (pointer: coarse)");
    if (!media) return;
    const sync = () => setTouch(media.matches);
    sync(); media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return <appearance.Provider value={{ c, style, Icon, touch, statusColors: statusPalette(colors), display: control.display }}>
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: c.surface0 }}>
      <View style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Pressable accessibilityRole="button" accessibilityLabel="打开 CoCo工作台" onPress={onWorkbench}>
            <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 20, fontWeight: "700" }}>CoCo工作台</Text>
          </Pressable>
          <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel="显示偏好" aria-haspopup="menu"
            accessibilityState={{ expanded: menu }} onPress={() => setMenu(value => !value)} testID="coco-display-trigger"
            style={{ width: 30, height: 30, alignItems: "center", justifyContent: "center", borderRadius: 6 }}>
            <Icon name="Settings2" size={14} color={c.foregroundMuted}/>
          </Pressable>
        </View>
      </View>
      <ScrollView contentContainerStyle={{ paddingLeft: 8, paddingRight: 13.33, paddingTop: 4, paddingBottom: 18 }}>{children}</ScrollView>
      {menu && <DisplayMenu {...control} colors={c} Icon={Icon} trigger={trigger} close={close} compact={compact} onSettings={onSettings}/>}
    </View>
  </appearance.Provider>;
}

export function SidebarGroup({ title, count, status, children }: { title: string; count: number; status?: WorkspaceIndicator; children: ReactNode }) {
  const { c, Icon, statusColors } = useSidebarLook();
  const [collapsed, setCollapsed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const heading = <>
    <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 12, fontWeight: "600" }}>{title}</Text>
    <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>{count}</Text>
  </>;
  const headerStyle = { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 7, marginBottom: 4 } as const;
  return <View style={{ marginTop: 12, gap: 2.67 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={title + "分组"} accessibilityState={{ expanded: !collapsed }}
      onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)} onPress={() => setCollapsed(value => !value)} style={headerStyle}>
      {hovered ? <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={14} color={c.foregroundMuted}/> :
        statusColors.dim && (status === "running" || status === "done") ? <SidebarArtwork name={status === "running" ? "group" : "done"} size={14} Icon={Icon}/> :
          <Icon name={status ? groupIcons[status] : "Pin"} size={14} color={status ? statusColors[status] : c.foregroundMuted}/>}
      {heading}
    </Pressable>
    {!collapsed && children}
  </View>;
}


function DiffLabel({ counts, conversation = false }: { counts: DiffCounts; conversation?: boolean }) {
  const { c } = useSidebarLook();
  const { added, deleted, binary, commits, fileChanges } = counts;
  const files = conversation && fileChanges && (fileChanges.added || fileChanges.deleted || fileChanges.edited) ? fileChanges : null;
  if (conversation && !added && !deleted && !files && !binary) return null;
  const label = ["代码 +" + added + " −" + deleted, files ? `文件新增 ${files.added}，删除 ${files.deleted}，编辑 ${files.edited}` : binary != null && "二进制 " + binary,
    !conversation && commits != null && "未推送 " + commits + " 个提交"].filter(Boolean).join("，");
  return <Text numberOfLines={1} accessibilityLabel={label} style={{ flexShrink: 1, maxWidth: conversation ? "55%" : undefined, fontSize: 11, lineHeight: 14, color: c.foregroundMuted, fontVariant: ["tabular-nums"] }}>
    {added || deleted ? <><Text style={{ color: c.statusSuccess }}>+{compactCount(added)}</Text>  <Text style={{ color: c.statusDanger }}>−{compactCount(deleted)}</Text></> : !conversation && !binary && !commits ? "–" : ""}
    {files ? <>
      {!!files.added && <Text style={{ color: c.statusSuccess }}> A {compactCount(files.added)}</Text>}
      {!!files.deleted && <Text style={{ color: c.statusDanger }}> D {compactCount(files.deleted)}</Text>}
      {!!files.edited && <Text style={{ color: c.statusWarning }}> E {compactCount(files.edited)}</Text>}
    </> : !!binary && <Text style={{ color: c.accent }}> B: {compactCount(binary)}</Text>}
    {!conversation && !!commits && <Text> · {compactCount(commits)} Commit</Text>}
  </Text>;
}

const line = { flexDirection: "row", alignItems: "center", minWidth: 0 } as const;
const nodeIconSize = 23 * 0.7;
const nodeCenterY = (padding: number) => padding + 12;
const nodeMinHeight = (style: SidebarStyle) => 37 + 2 * (style.padding - 4) + 2 * (style.fontSize - 14);
const railWidth = 2;
function RowTime({ value, color, fontSize }: { value: string; color: string; fontSize: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (Date.now() - Date.parse(value) >= 7 * 86400000) return;
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, [value]);
  return <Text testID="coco-row-time" style={{ color, fontSize }}>{formatRowTime(value, now)}</Text>;
}
// The trunk ends at the last marker, which can sit on a Flow label or at the center of a single-line row.
const LastNodeTail = createContext<((tail: number | null) => void) | null>(null);
export function SidebarWorkspace({ name, metadata, identity, image, status, statusLabel, selected, expandable, expanded,
  onToggle, onOpen, counts, taskCount, diffError, actions, children, inProject = false, timestamp }: {
  name: string; metadata: WorkspaceMetadata; identity: string; image?: string | null; status: WorkspaceIndicator; statusLabel?: string | null;
  selected: boolean; expandable: boolean; expanded: boolean; onToggle: () => void; onOpen: () => void;
  counts?: DiffCounts | null; taskCount?: number; diffError?: boolean; actions?: WorkspaceActions; children?: ReactNode;
  inProject?: boolean; timestamp?: string | null;
}) {
  const { c, style: s, Icon, statusColors, touch, display } = useSidebarLook();
  const [hover, setHover] = useState(false), [keyboard, setKeyboard] = useState(false), [menu, setMenu] = useState(false);
  const archiving = useRef(false);
  const [archiveError, setArchiveError] = useState("");
  const [lastTail, setLastTail] = useState<number | null>(null);
  const closeMenu = useCallback(() => setMenu(false), []);
  const backdrop = selected ? statusColors.selected : c.surface0;
  const tree = expandable && expanded;
  // Keep the optical center of the project artwork as its mask changes size.
  const tileTop = s.padding - 4 + (selected ? 21.33 : expandable ? 21.67 : 20) - projectTileSize / 2;
  const showMenu = !!actions && (hover || keyboard || menu || touch);
  const rowEnd = expandable ? 23.33 : 9.67;
  const showCounts = display.trailing === "diff" && counts && (!tree || counts.commits == null);
  const title = display.title === "branch" && metadata.branch ? metadata.branch : name;
  const fontDelta = s.fontSize - 14;
  const meta = { color: c.foregroundMuted, fontSize: 11 + fontDelta, lineHeight: 14 + fontDelta } as const;
  const nameStyle = { flex: 1, minWidth: 0, color: c.foreground, fontSize: s.fontSize - (expandable ? 0 : 1),
    fontWeight: expandable ? "700" : "600", lineHeight: 20 + fontDelta } as const;
  const pointerButton = { width: 18, height: 18, alignItems: "center", justifyContent: "center" } as const;
  function focus(e: FocusEvent) {
    setKeyboard(Platform.OS !== "web" || !!(e.currentTarget as unknown as HTMLElement).matches?.(":focus-visible"));
  }
  async function archive() {
    if (!actions || archiving.current) return;
    archiving.current = true;
    setArchiveError("");
    closeMenu();
    try { await actions.archive(); }
    catch (error) { setArchiveError(error instanceof Error ? error.message : String(error)); }
    finally { archiving.current = false; }
  }
  return <View style={{ zIndex: menu ? 4 : 0 }}>
    <View testID="coco-workspace-tree">
      <View testID="coco-workspace-row" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}
        style={{ ...line, minHeight: 36.67 + 2 * s.padding + 2 * fontDelta, borderRadius: s.radius, backgroundColor: backdrop }}>
        <ProjectTile name={name} projectName={metadata.project} identity={identity} image={image} status={status}
          label={statusLabel || statusLabels[status]} selected={selected} expanded={tree} expandable={expandable}
          nested={inProject} top={tileTop} backdrop={backdrop} colors={c} palette={statusColors} Icon={Icon} onPress={expandable ? onToggle : onOpen}/>
        <Pressable accessibilityRole="button" accessibilityLabel={"打开工作区 " + name} accessibilityHint={statusLabel || statusLabels[status]} accessibilityState={{ selected }} aria-selected={selected}
          onPress={onOpen} onFocus={focus} onBlur={() => setKeyboard(false)}
          style={{ flex: 1, minWidth: 0, alignSelf: "stretch", paddingTop: s.padding + (tree ? -1.33 : 0.1), paddingRight: rowEnd, gap: 1.8 }}>
          <View style={{ ...line, gap: 8 }}>
            <Text testID="coco-workspace-title" numberOfLines={1} ellipsizeMode="tail" style={nameStyle}>{title}</Text>
            {showMenu ? <View style={{ width: touch ? 24 : 44 }}/> : showCounts ? <View style={{ maxWidth: "55%" }}><DiffLabel counts={counts}/></View> :
              display.trailing === "timestamp" && timestamp && <RowTime value={timestamp} color={meta.color} fontSize={meta.fontSize}/>}
          </View>
          <View style={{ ...line, gap: 4, justifyContent: expandable && !tree ? "space-between" : "flex-start" }}>
            <WorkspaceMetaLine data={metadata} display={display} inProject={inProject} colors={c} dark={statusColors.dim} size={12 + fontDelta} Icon={Icon}/>
            {expandable && !tree && taskCount != null && <Text numberOfLines={1} style={meta}>任务：{taskCount}</Text>}
            {display.trailing === "diff" && diffError && <Text numberOfLines={1} style={{ color: c.statusWarning, fontSize: 10 }}>更改读取失败</Text>}
          </View>
        </Pressable>
        {actions && <View testID="coco-workspace-actions" pointerEvents={showMenu ? "auto" : "none"} style={{ position: "absolute",
          top: s.padding + (tree ? 0 : 1), right: rowEnd, flexDirection: "row", alignItems: "center", gap: 8, opacity: showMenu ? 1 : 0 }}>
          {!touch && <Pressable accessibilityRole="button" accessibilityLabel={"归档工作区 " + name} hitSlop={3}
            onFocus={focus} onBlur={() => setKeyboard(false)} onPress={() => void archive()} style={pointerButton}>
            <Icon name="Archive" size={14} color={c.foregroundMuted}/>
          </Pressable>}
          <Pressable accessibilityRole="button" accessibilityLabel={name + "更多操作"} accessibilityState={{ expanded: menu }} hitSlop={3}
            onFocus={focus} onBlur={() => setKeyboard(false)} onPress={() => setMenu(v => !v)}
            style={touch ? { ...pointerButton, width: 24, height: 24 } : pointerButton}>
            <Icon name="EllipsisVertical" size={14} color={c.foregroundMuted}/>
          </Pressable>
        </View>}
      </View>
      {tree && <View style={{ marginRight: 8.33, marginTop: 3, minWidth: 0 }}>
        <LastNodeTail.Provider value={setLastTail}>{children}</LastNodeTail.Provider>
      </View>}
      {tree && !!taskCount && lastTail != null && <View pointerEvents="none" testID="coco-tree-rail"
        style={{ position: "absolute", left: workspaceTreeAxis - railWidth / 2, width: railWidth, top: tileTop + projectTileSize,
          bottom: lastTail - railWidth / 2, backgroundColor: c.border }}/>}
    </View>
    {menu && actions && <WorkspaceMenu name={name} colors={c} actions={actions} onClose={closeMenu}/>}
    {!!archiveError && <Text accessibilityRole="alert" style={{ paddingLeft: 8, color: c.statusDanger, fontSize: 11 }}>{archiveError}</Text>}
  </View>;
}

export function SidebarAgentNotice({ warning, children }: { warning?: boolean; children: ReactNode }) {
  const { c, style } = useSidebarLook();
  return <Text style={warning ? { marginLeft: style.indent, color: c.statusWarning }
    : { paddingLeft: style.indent + 22, fontSize: 12, color: c.foregroundMuted }}>{children}</Text>;
}

export function SidebarAgent({ name, tag, round, state, status, selected, last, counts, onOpen, onRun }: {
  name: string; tag?: string; round?: number; state: string; status: RowStatus; selected: boolean; last: boolean;
  counts?: DiffCounts | null; onOpen: () => void; onRun?: () => void;
}) {
  const { c, style: s, statusColors, Icon, display } = useSidebarLook();
  const reportTail = useContext(LastNodeTail);
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const delta = s.fontSize - 14, inset = s.padding - 4;
  const minHeight = nodeMinHeight(s);
  const height = Math.max(minHeight, measuredHeight);
  const markerTop = tag ? nodeCenterY(s.padding) : "50%";
  const tail = tag ? height - nodeCenterY(s.padding) : height / 2;
  useLayoutEffect(() => {
    if (!last || !reportTail) return;
    reportTail(tail);
    return () => reportTail(null);
  }, [last, reportTail, tail]);
  const textLeft = s.indent + 44;
  const iconLeft = textLeft - sidebarIconGap - nodeIconSize;
  const armLeft = workspaceTreeAxis - railWidth / 2;
  const backdrop = selected ? statusColors.selected : c.surface0;
  const topTag = <Text testID="coco-node-tag" numberOfLines={1} style={{ fontSize: 10 + delta, lineHeight: 15 + delta, color: c.foregroundMuted }}>
    <Text style={{ color: c.accent, fontWeight: "700" }}>{tag}</Text>{round != null && "  ·  第 " + round + " 轮"}
  </Text>;
  const nameStyle = { fontSize: 12 + delta, lineHeight: 15 + delta } as const;
  return <View testID="coco-agent-row" onLayout={last ? e => setMeasuredHeight(e.nativeEvent.layout.height) : undefined}
    style={{ minHeight, marginBottom: last ? 0 : 5, paddingLeft: textLeft, paddingRight: 15,
      justifyContent: tag ? "flex-start" : "center", paddingTop: tag ? inset : 0, paddingBottom: tag ? inset + 3 : 0 }}>
    {selected && <View testID="coco-agent-selection" pointerEvents="none" style={{ position: "absolute", left: s.indent,
      right: 0, top: 0, bottom: 0, borderRadius: s.radius, backgroundColor: backdrop }}/>}
    <View pointerEvents="none" testID="coco-branch-arm" style={{ position: "absolute", left: armLeft, top: markerTop, marginTop: -railWidth / 2,
      width: iconLeft - sidebarIconGap - armLeft, height: railWidth, backgroundColor: c.border }}/>
    <Pressable accessibilityRole="button" accessibilityLabel={"打开会话 " + name} accessibilityHint={state} accessibilityState={{ selected }} aria-selected={selected} onPress={onOpen}
      style={{ position: "absolute", left: s.indent, right: 0, top: 0, bottom: 0 }}>
      <View style={{ position: "absolute", top: markerTop, marginTop: -nodeIconSize / 2, left: iconLeft - s.indent,
        width: nodeIconSize, height: nodeIconSize, alignItems: "center", justifyContent: "center" }}>
        {tag ? <WorkspaceStatusMark status={status} label={state} color={statusColors[status]} backdrop={backdrop} dim={statusColors.dim} size={nodeIconSize} Icon={Icon}/>
          : <StatusDot color={statusColors[status]} muted={status === "idle" || status === "done"}/>}
      </View>
    </Pressable>
    {tag ? <>
      <View pointerEvents="box-none" style={{ ...line, minHeight: 15 + delta, gap: 5, justifyContent: "space-between" }}>
        {onRun ? <Pressable accessibilityRole="button" accessibilityLabel={"查看 Flow 群聊 " + tag} onPress={onRun}
          style={{ flexShrink: 1, minWidth: 0 }}>{topTag}</Pressable> : <View pointerEvents="none" style={{ flexShrink: 1 }}>{topTag}</View>}
        {display.trailing === "diff" && counts && <View pointerEvents="none" style={{ maxWidth: "55%" }}><DiffLabel counts={counts}/></View>}
      </View>
      <View pointerEvents="none" style={{ ...line, justifyContent: "space-between", gap: 6, minHeight: 16 + delta }}>
        <Text testID="coco-node-name" numberOfLines={1} style={{ ...nameStyle, flexShrink: 1, color: statusColors.node }}>{name}</Text>
        <Text numberOfLines={1} style={{ color: statusColors[status], fontSize: 10 + delta, lineHeight: 14 + delta }}>{state}</Text>
      </View>
    </> : <View pointerEvents="none" style={{ ...line, gap: 6 }}>
      <Text testID="coco-node-name" numberOfLines={1} ellipsizeMode="tail" style={{ ...nameStyle, flex: 1, minWidth: 0, color: c.foreground }}>{name}</Text>
      {display.trailing === "diff" && counts && <DiffLabel counts={counts} conversation/>}
    </View>}
  </View>;
}
