import { createContext, useContext, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import type { SidebarStyle } from "./sidebar-style";
import { groupIcons, statusLabels, statusPalette, WorkspaceStatusMark, type SidebarIcon } from "./sidebar-status";

type Colors = PluginTheme["colors"];
export type Grouping = "status" | "project";
export type DiffCounts = { added: number; deleted: number; binary?: number; commits?: number };
const appearance = createContext<{
  c: Colors; style: SidebarStyle; Icon: SidebarIcon; statusColors: ReturnType<typeof statusPalette>; grouping: Grouping;
} | null>(null);
function useLook() { return useContext(appearance)!; }

export function SidebarFrame({ colors, style, grouping, Icon, onGroup, onWorkbench, onSettings, children }: {
  colors: Colors; style: SidebarStyle; grouping: Grouping; Icon: SidebarIcon; onGroup: (value: Grouping) => void;
  onWorkbench: () => void; onSettings: () => void; children: ReactNode;
}) {
  const c = style.accent ? { ...colors, accent: style.accent } : colors;
  return <appearance.Provider value={{ c, style, Icon, statusColors: statusPalette(colors), grouping }}>
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: c.surface0 }}>
      <View style={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: 9, gap: 12, borderBottomWidth: 1, borderColor: c.border }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Pressable accessibilityRole="button" accessibilityLabel="打开 CoCo工作台" onPress={onWorkbench}>
            <Text style={{ color: c.foreground, fontSize: style.fontSize + 2, fontWeight: "700" }}>CoCo工作台 <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>↗</Text></Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="设置侧栏样式" onPress={onSettings} hitSlop={5}>
            <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>样式</Text>
          </Pressable>
        </View>
        <View style={{ flexDirection: "row", alignSelf: "flex-start", padding: 2, borderRadius: 7, backgroundColor: c.surface1 }}>
          {(["status", "project"] as const).map(value => <Pressable key={value} accessibilityRole="button"
            accessibilityState={{ selected: grouping === value }} onPress={() => onGroup(value)}
            style={{ borderRadius: 5, paddingHorizontal: 12, paddingVertical: 4, backgroundColor: grouping === value ? c.surface2 : c.surface1 }}>
            <Text style={{ color: grouping === value ? c.foreground : c.foregroundMuted, fontSize: 12 }}>{value === "status" ? "按状态" : "按项目"}</Text>
          </Pressable>)}
        </View>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 4, paddingBottom: 18 }}>{children}</ScrollView>
    </View>
  </appearance.Provider>;
}

export function SidebarGroup({ title, count, status, children }: { title: string; count: number; status?: WorkspaceIndicator; children: ReactNode }) {
  const { c, Icon, statusColors } = useLook();
  const [collapsed, setCollapsed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const heading = <>
    <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 12, fontWeight: "600" }}>{title}</Text>
    <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>{count}</Text>
  </>;
  const headerStyle = { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 7, marginBottom: 4 } as const;
  return <View style={{ marginTop: 12, gap: 2 }}>
    {status ? <Pressable accessibilityRole="button" accessibilityLabel={title + "分组"} accessibilityState={{ expanded: !collapsed }}
      onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)} onPress={() => setCollapsed(value => !value)} style={headerStyle}>
      <Icon name={hovered ? (collapsed ? "ChevronRight" : "ChevronDown") : groupIcons[status]}
        size={14} color={hovered ? c.foregroundMuted : statusColors[status]}/>{heading}
    </Pressable> : <View style={headerStyle}>{heading}</View>}
    {(!status || !collapsed) && children}
  </View>;
}

function shortCount(n: number) { return n < 1000 ? String(n) : `${+(n / 1000).toFixed(1)}k`; }
function DiffLabel({ counts }: { counts: DiffCounts }) {
  const { c } = useLook();
  const { added, deleted, binary, commits } = counts;
  const label = [`代码 +${added} −${deleted}`, binary != null && `二进制 ${binary}`, commits != null && `未推送 ${commits} 个提交`].filter(Boolean).join("，");
  return <Text accessibilityLabel={label} style={{ fontSize: 11, color: c.foregroundMuted, fontVariant: ["tabular-nums"] }}>
    {added || deleted ? <><Text style={{ color: c.statusSuccess }}>+{shortCount(added)}</Text> <Text style={{ color: c.statusDanger }}>−{shortCount(deleted)}</Text></> : !binary && !commits ? "–" : ""}
    {!!binary && <Text style={{ color: c.accent }}> B: {shortCount(binary)}</Text>}
    {!!commits && <Text> · {shortCount(commits)} Commit</Text>}
  </Text>;
}

export function SidebarWorkspace({ name, detail, projectName, status, statusLabel, selected, expandable, expanded, onToggle, onOpen, counts, diffError, children }: {
  name: string; detail: string; projectName: string; status: WorkspaceIndicator; statusLabel?: string | null;
  selected: boolean; expandable: boolean; expanded: boolean; onToggle: () => void;
  onOpen: () => void; counts?: DiffCounts | null; diffError?: boolean; children?: ReactNode;
}) {
  const { c, style: s, grouping, Icon, statusColors } = useLook();
  const backdrop = selected ? c.surface1 : c.surface0;
  const mark = <WorkspaceStatusMark status={status} label={statusLabel || statusLabels[status]}
    color={statusColors[status]} backdrop={backdrop} Icon={Icon}/>;
  return <View>
    <View style={{ flexDirection: "row", alignItems: "center", borderRadius: s.radius, backgroundColor: backdrop }}>
      {expandable ? <Pressable accessibilityRole="button" accessibilityLabel={(expanded ? "收起" : "展开") + name}
        accessibilityState={{ expanded }} onPress={onToggle} style={{ width: 28, alignSelf: "stretch", alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 7, height: 7, borderRightWidth: 1.5, borderBottomWidth: 1.5, borderColor: c.foregroundMuted, transform: [{rotate: expanded ? "45deg" : "-45deg"}] }}/>
      </Pressable> : <View style={{ width: 12 }}/>}
      <Pressable accessibilityRole="button" accessibilityLabel={"打开工作区 " + name} accessibilityState={{ selected }} onPress={onOpen}
        style={{ flex: 1, minWidth: 0, paddingVertical: s.padding, paddingRight: 8, flexDirection: "row", gap: 8 }}>
        <View style={{ width: 20, height: 20, alignItems: "center", justifyContent: "center" }}>
          {grouping === "status" && projectName ? <>
            <View style={{ width: 16, height: 16, borderRadius: 4, alignItems: "center", justifyContent: "center", backgroundColor: c.surface2 }}>
              <Text style={{ fontSize: 10, fontWeight: "600", color: c.foregroundMuted }}>{Array.from(projectName.trim())[0]?.toUpperCase()}</Text>
            </View>
            {status !== "done" && <View style={{ position: "absolute", right: -3, bottom: -2 }}>{mark}</View>}
          </> : mark}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text numberOfLines={1} style={{ color: c.foreground, fontWeight: "600", fontSize: s.fontSize, lineHeight: 20 }}>{name}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 4 }}>
            {!!detail && <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: 11, flexShrink: 1 }}>{detail}</Text>}
            {counts && <DiffLabel counts={counts}/>}
            {diffError && <Text style={{ color: c.statusWarning, fontSize: 11 }}>更改读取失败</Text>}
          </View>
        </View>
      </Pressable>
    </View>
    {expandable && expanded && <View style={{ marginLeft: s.indent, marginVertical: 3, paddingLeft: 7, borderLeftWidth: 1, borderColor: c.border, gap: 3 }}>{children}</View>}
  </View>;
}

export function SidebarAgent({ name, tag, round, state, action, selected, onOpen, onRun }: {
  name: string; tag?: string; round?: number; state: string; action?: string; selected: boolean; onOpen: () => void; onRun?: () => void;
}) {
  const { c, style: s } = useLook();
  return <View style={{ paddingHorizontal: 8, paddingVertical: Math.max(3, s.padding - 2), gap: 4, borderRadius: s.radius, backgroundColor: selected ? c.surface2 : c.surface0 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={"打开会话 " + name} accessibilityState={{ selected }} onPress={onOpen} style={{ gap: 4 }}>
      {!!tag && <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
        <Text numberOfLines={1} style={{ color: c.accent, fontSize: 11, fontWeight: "600", flexShrink: 1 }}>{tag}</Text>
        <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>· 第 {round} 轮</Text>
      </View>}
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
        <Text numberOfLines={2} style={{ flex: 1, color: c.foreground, fontSize: s.fontSize - 1 }}>{name}</Text>
        <Text style={{ color: c.foregroundMuted, fontSize: 10 }}>{state}</Text>
      </View>
    </Pressable>
    {onRun && <Pressable accessibilityRole="button" accessibilityLabel={action || "查看 Flow 群聊"} onPress={onRun} style={{ alignSelf: "flex-start" }}>
      <Text style={{ color: action ? c.statusWarning : c.foregroundMuted, fontSize: 11 }}>{action || "Flow 群聊"} ↗</Text>
    </Pressable>}
    {!onRun && !!action && <Text style={{ color: c.statusWarning, fontSize: 11 }}>{action}</Text>}
  </View>;
}
