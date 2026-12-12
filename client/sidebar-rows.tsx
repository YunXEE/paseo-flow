import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { Platform, Pressable, ScrollView, Text, View, type FocusEvent, type PressableStateCallbackType } from "react-native";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import type { SidebarStyle } from "./sidebar-style";
import { statusLabels, type SidebarIcon, type RowState } from "./sidebar-status";
import { statusPalette } from "./status-colors";

import { ProjectTile, projectTileSize, workspaceTreeAxis } from "./sidebar-project-tile";
import { WorkspaceMenu, type WorkspaceActions } from "./sidebar-menu";
import { WorkspaceMetaLine, type WorkspaceMetadata } from "./sidebar-metadata";
import { compactCount, type DiffCounts } from "./pill-model";
import { DisplayMenu, type DisplayControl } from "./sidebar-display-menu";
import { formatRowTime, type SidebarDisplay } from "./sidebar-display";
import { RunProgressBar, type ProgressCounts } from "./run-progress";
import { visibleGroupRows, type RunGroup, type RunGroupRow } from "./sidebar-runs";
import { runGroupDetail } from "./run-labels";
import { tr, trText } from "./i18n";

type Colors = PluginTheme["colors"];
const appearance = createContext<{
  c: Colors; style: SidebarStyle; Icon: SidebarIcon; touch: boolean; compact: boolean; statusColors: ReturnType<typeof statusPalette>; display: SidebarDisplay;
} | null>(null);
export function useSidebarLook() { return useContext(appearance)!; }

const headerButtonStyle = { width: 30, height: 30, alignItems: "center", justifyContent: "center", borderRadius: 6 } as const;
const sidebarWebStyles = `
  [data-testid="coco-sidebar-frame"] :is([role="button"],button):active { opacity: .65 !important; }
`;

export function SidebarFrame({ colors, style, Icon, onSettings, children, compact = false, ...control }: DisplayControl & {
  colors: Colors; style: SidebarStyle; compact?: boolean; Icon: SidebarIcon; onSettings: () => void; children: ReactNode;
}) {
  const c = useMemo(() => style.accent ? { ...colors, accent: style.accent } : colors, [colors, style.accent]);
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
  const look = useMemo(() => ({ c, style, Icon, touch, compact, statusColors: statusPalette(colors), display: control.display }),
    [c, style, Icon, touch, compact, colors, control.display]);
  return <appearance.Provider value={look}>
    <View testID="coco-sidebar-frame" style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: c.surface0 }}>
      {Platform.OS === "web" && <style>{sidebarWebStyles}</style>}
      {/* Sized like Paseo's own "Workspaces" section label: small, muted, normal weight. */}
      <View style={{ paddingLeft: 15, paddingRight: 8 }}>
        <View style={{ minHeight: 36, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text accessibilityRole="header" numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: 12, fontWeight: "400" }}>Flow</Text>
          <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel={tr("显示偏好")} aria-haspopup="menu"
            aria-expanded={menu} onPress={() => setMenu(value => !value)} testID="coco-display-trigger" style={headerButtonStyle}>
            <Icon name="SlidersHorizontal" size={14} color={c.foregroundMuted}/>
          </Pressable>
        </View>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingLeft: 8, paddingRight: 13.33, paddingTop: 4, paddingBottom: 18 }}>{children}</ScrollView>
      <DisplayMenu {...control} colors={c} Icon={Icon} open={menu} trigger={trigger} close={close} compact={compact} touch={touch} onSettings={onSettings}/>
    </View>
  </appearance.Provider>;
}

/**
 * One run's group: an arrow that folds it and the Flow's name in gray, then the run's progress bar with done/total and
 * what holds the run. 「其他工作区」 uses the same header without the progress line.
 */
export function SidebarRunGroup({ title, progress, total, detail, collapsed, onToggle, children }: {
  title: string; progress?: ProgressCounts; total?: number; detail?: string; collapsed: boolean; onToggle: () => void; children?: ReactNode;
}) {
  const { c, Icon, statusColors } = useSidebarLook();
  return <View testID="coco-run-group" style={{ paddingBottom: 12, gap: 2 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={tr("{title}分组",{title})} accessibilityState={{ expanded: !collapsed }} onPress={onToggle}
      style={({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 8,
        paddingVertical: 8, paddingLeft: 8, paddingRight: 12, borderRadius: 8, opacity: pressed ? 0.65 : 1, backgroundColor: hovered ? statusColors.selected : "transparent" })}>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: 13, lineHeight: 20 }}>{title}</Text>
        {total != null && <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <RunProgressBar c={c} counts={progress ?? {}} total={total}/>
          {!!detail && <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foregroundMuted, fontSize: 11, lineHeight: 14, fontVariant: ["tabular-nums"] }}>{detail}</Text>}
        </View>}
      </View>
      {/* As in Paseo's own group headers, the chevron centres 2 in from the content's end, the rail the row actions sit on. */}
      <View style={{ width: 16, height: 24, marginRight: -6, alignItems: "center", justifyContent: "center" }}>
        <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={16} color={c.foregroundMuted}/>
      </View>
    </Pressable>
    {/* Rows start on the header's left edge, as in Paseo: a group header is told apart by its muted name, not an indent. */}
    {children != null && <View style={{ gap: 2 }}>{children}</View>}
  </View>;
}

/** A run's group, or 「其他工作区」, with the rows it shows. A folded group shows only its header. */
export function SidebarRunSection({ group, active, collapsed, more, onFold, onMore, renderRow }: {
  group: RunGroup; active?: string; collapsed: boolean; more: boolean;
  onFold: (collapsed: boolean) => void; onMore: () => void; renderRow: (row: RunGroupRow) => ReactNode;
}) {
  const shown = visibleGroupRows(group.rows, { collapsed, more, active });
  const run = group.run;
  return <SidebarRunGroup title={group.title} collapsed={collapsed} onToggle={() => onFold(!collapsed)}
    progress={run?.progress} total={run?.total} detail={run && runGroupDetail(run)}>
    {shown.rows.length || shown.overflow ? <>
      {shown.rows.map(renderRow)}
      {shown.overflow && <SidebarShowMore open={more} onPress={onMore}/>}
    </> : null}
  </SidebarRunGroup>;
}

/** The last row of a group with more finished rows than it shows. */
export function SidebarShowMore({ open, onPress }: { open: boolean; onPress: () => void }) {
  const { c, Icon } = useSidebarLook();
  return <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onPress}
    style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, paddingLeft: 8, paddingRight: 12, borderRadius: 8, opacity: pressed ? 0.65 : 1 })}>
    <View style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center" }}>
      <Icon name={open ? "ChevronUp" : "ChevronDown"} size={12} color={c.foregroundMuted}/>
    </View>
    <Text style={{ color: c.foregroundMuted, fontSize: 13, lineHeight: 20 }}>{open ? tr("收起") : tr("显示更多")}</Text>
  </Pressable>;
}

function DiffLabel({ counts, conversation = false }: { counts: DiffCounts; conversation?: boolean }) {
  const { c } = useSidebarLook();
  const { added, deleted, binary, commits, fileChanges } = counts;
  const files = conversation && fileChanges && (fileChanges.added || fileChanges.deleted || fileChanges.edited) ? fileChanges : null;
  if (conversation && !added && !deleted && !files && !binary) return null;
  const label = [tr("代码 +{added} −{deleted}",{added,deleted}), files ? tr("文件新增 {added}，删除 {deleted}，编辑 {edited}",{added:files.added,deleted:files.deleted,edited:files.edited}) : binary != null && tr("二进制 {binary}",{binary}),
    !conversation && commits != null && tr("未推送 {commits} 个提交",{commits})].filter(Boolean).join("，");
  return <Text numberOfLines={1} accessibilityLabel={label} style={{ flexShrink: 1, maxWidth: conversation ? "55%" : undefined, fontSize: 11, lineHeight: 14, color: c.foregroundMuted, fontVariant: ["tabular-nums"] }}>
    {added || deleted ? <><Text style={{ color: c.statusSuccess }}>+{compactCount(added)}</Text>  <Text style={{ color: c.statusDanger }}>−{compactCount(deleted)}</Text></> : ""}
    {files ? <>
      {!!files.added && <Text style={{ color: c.statusSuccess }}> A {compactCount(files.added)}</Text>}
      {!!files.deleted && <Text style={{ color: c.statusDanger }}> D {compactCount(files.deleted)}</Text>}
      {!!files.edited && <Text style={{ color: c.statusWarning }}> E {compactCount(files.edited)}</Text>}
    </> : !!binary && <Text style={{ color: c.accent }}> B: {compactCount(binary)}</Text>}
    {!conversation && !!commits && <Text> · {compactCount(commits)} Commit</Text>}
  </Text>;
}

const line = { flexDirection: "row", alignItems: "center", minWidth: 0 } as const;
const nodeMinHeight = (style: SidebarStyle) => 37 + 2 * (style.padding - 4) + 2 * (style.fontSize - 14);
const nodeSpacing = 5;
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
export function SidebarWorkspace({ name, metadata, icon, status, statusLabel, selected, expandable, expanded, checkingChildren = 0,
  onToggle, onOpen, counts, taskCount, diffError, actions, children, inProject = false, timestamp, opening, onFailure, badgeError, visibilityRef, flowState }: {
  name: string; metadata: WorkspaceMetadata; icon: ReactNode; status: WorkspaceIndicator; statusLabel?: string | null;
  selected: boolean; expandable: boolean; expanded: boolean; checkingChildren?: number; onToggle: () => void; onOpen: () => void;
  counts?: DiffCounts | null; taskCount?: number; diffError?: boolean; actions?: WorkspaceActions; children?: ReactNode;
  inProject?: boolean; timestamp?: string | null; opening?: boolean; onFailure?: (message: string) => void; badgeError?: boolean; visibilityRef?:Ref<View>;
  flowState?: RowState;
}) {
  const { c, style: s, Icon, statusColors, touch, display } = useSidebarLook();
  const [hover, setHover] = useState(false), [keyboard, setKeyboard] = useState(false), [menu, setMenu] = useState(false);
  const archiving = useRef(false);
  const [lastTail, setLastTail] = useState<number | null>(null);
  const closeMenu = useCallback(() => setMenu(false), []);
  const menuButton = useRef<View>(null);
  const backdrop = selected ? statusColors.selected : hover && !touch ? statusColors.hover : c.surface0;
  const tree = expandable && expanded;
  const disclosure = expandable || checkingChildren > 0;
  const managed = taskCount != null;
  // Keep the optical center of the project artwork as its mask changes size.
  const tileTop = s.padding - 4 + (selected ? 21.33 : managed ? 21.67 : 20) - projectTileSize / 2;
  const showMenu = !!actions && (hover || keyboard || menu || touch);
  const rowEnd = managed ? 23.33 : 9.67;
  const showCounts = display.trailing === "diff" && counts && (!tree || counts.commits == null);
  const title = display.title === "branch" && metadata.branch ? metadata.branch : name;
  const fontDelta = s.fontSize - 14;
  const meta = { color: c.foregroundMuted, fontSize: 11 + fontDelta, lineHeight: 14 + fontDelta } as const;
  const nameStyle = { flex: 1, minWidth: 0, color: c.foreground, fontSize: 13 + fontDelta,
    fontWeight: "500", lineHeight: 20 + fontDelta } as const;
  const pointerButton = { width: 18, height: 18, alignItems: "center", justifyContent: "center" } as const;
  function focus(e: FocusEvent) {
    setKeyboard(Platform.OS !== "web" || !!(e.currentTarget as unknown as HTMLElement).matches?.(":focus-visible"));
  }
  async function archive() {
    if (!actions || archiving.current) return;
    archiving.current = true;
    closeMenu();
    try { await actions.archive(); }
    catch (error) { onFailure?.(trText(error instanceof Error ? error.message : String(error))); }
    finally { archiving.current = false; }
  }
  const bodyStyle = { flex: 1, minWidth: 0, alignSelf: "stretch", paddingTop: s.padding + (tree ? -1.33 : 0.1), paddingRight: rowEnd, gap: 1.8 } as const;
  const body = <>
    <View style={{ ...line, gap: 8 }}>
      <Text testID="coco-workspace-title" numberOfLines={1} ellipsizeMode="tail" style={nameStyle}>{title}</Text>
      {showMenu ? <View style={{ width: touch ? 24 : 44 }}/> : showCounts ? <View style={{ maxWidth: "55%" }}><DiffLabel counts={counts}/></View> :
        display.trailing === "timestamp" && timestamp && <RowTime value={timestamp} color={meta.color} fontSize={meta.fontSize}/>}
    </View>
    <View style={{ ...line, gap: 4, justifyContent: managed && !tree ? "space-between" : "flex-start" }}>
      <WorkspaceMetaLine data={metadata} display={display} inProject={inProject} colors={c} dark={statusColors.dim} size={12 + fontDelta} Icon={Icon}/>
      {opening ? <Text accessibilityLiveRegion="polite" numberOfLines={1} style={meta}>{tr("正在打开…")}</Text> :
        flowState ? <Text testID="coco-flow-state" numberOfLines={1} style={{ ...meta, marginLeft: "auto", flexShrink: 0, color: statusColors[flowState.status] }}>{flowState.state}</Text> :
        managed && !tree && <Text numberOfLines={1} style={meta}>{tr("任务：{taskCount}",{taskCount})}</Text>}
      {badgeError && <Text numberOfLines={1} style={{ ...meta, color: c.statusWarning }}>{tr("Flow 状态暂不可用")}</Text>}
      {display.trailing === "diff" && diffError && <Text numberOfLines={1} style={{ color: c.statusWarning, fontSize: 10 }}>{tr("更改读取失败")}</Text>}
    </View>
  </>;
  return <View ref={visibilityRef} collapsable={false}>
    <View testID="coco-workspace-tree">
      <View testID="coco-workspace-row" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}
        style={{ ...line, minHeight: 36.67 + 2 * s.padding + 2 * fontDelta, borderRadius: s.radius, backgroundColor: backdrop }}>
        <ProjectTile name={name} icon={icon} status={status}
          label={statusLabel || tr(statusLabels[status])} selected={selected} expanded={expanded} expandable={disclosure}
          nested={inProject} top={tileTop} backdrop={backdrop} colors={c} palette={statusColors} Icon={Icon} onPress={disclosure ? onToggle : onOpen}/>
        <Pressable accessibilityRole="button" accessibilityLabel={tr("打开工作区 {name}",{name})} accessibilityHint={statusLabel || tr(statusLabels[status])}
          accessibilityState={{ selected, busy: opening }} aria-selected={selected} onPress={onOpen} onFocus={focus} onBlur={() => setKeyboard(false)}
          style={({ pressed }) => [bodyStyle, pressed && { opacity: 0.65 }]}><View pointerEvents="none" style={{gap:bodyStyle.gap}}>{body}</View></Pressable>
        {actions && <View testID="coco-workspace-actions" pointerEvents={showMenu ? "box-none" : "none"} style={{ position: "absolute",
          top: s.padding + (tree ? 0 : 1), right: rowEnd, flexDirection: "row", alignItems: "center", gap: 8, opacity: showMenu ? 1 : 0 }}>
          {!touch && <Pressable accessibilityRole="button" accessibilityLabel={tr("归档工作区 {name}",{name})} hitSlop={3}
            onFocus={focus} onBlur={() => setKeyboard(false)} onPress={() => void archive()} style={pointerButton}>
            <Icon name="Archive" size={14} color={c.foregroundMuted}/>
          </Pressable>}
          <Pressable ref={menuButton} accessibilityRole="button" accessibilityLabel={tr("{name}更多操作",{name})} aria-expanded={menu}
            aria-haspopup="menu" hitSlop={3} onFocus={focus} onBlur={() => setKeyboard(false)} onPress={() => setMenu(v => !v)}
            style={touch ? { ...pointerButton, width: 24, height: 24 } : pointerButton}>
            <Icon name="EllipsisVertical" size={14} color={c.foregroundMuted}/>
          </Pressable>
        </View>}
      </View>
      {disclosure && expanded && <View style={{ marginRight: 8.33, marginTop: 3, minWidth: 0,
        minHeight: checkingChildren ? checkingChildren * nodeMinHeight(s) + (checkingChildren - 1) * nodeSpacing : undefined }}>
        {checkingChildren ? <SidebarAgentNotice>{tr("正在读取子会话…")}</SidebarAgentNotice> :
          <LastNodeTail.Provider value={setLastTail}>{children}</LastNodeTail.Provider>}
      </View>}
      {tree && !!taskCount && lastTail != null && <View pointerEvents="none" testID="coco-tree-rail"
        style={{ position: "absolute", left: workspaceTreeAxis - railWidth / 2, width: railWidth, top: tileTop + projectTileSize,
          bottom: lastTail - railWidth / 2, backgroundColor: c.border }}/>}
    </View>
    {actions && <WorkspaceMenu name={name} colors={c} Icon={Icon} actions={actions} open={menu} anchor={menuButton} touch={touch} onClose={closeMenu}/>}
  </View>;
}

export function SidebarAgentNotice({ warning, children }: { warning?: boolean; children: ReactNode }) {
  const { c, style } = useSidebarLook();
  return <Text style={warning ? { marginLeft: style.indent, color: c.statusWarning }
    : { paddingLeft: style.indent + 22, fontSize: 12, color: c.foregroundMuted }}>{children}</Text>;
}
