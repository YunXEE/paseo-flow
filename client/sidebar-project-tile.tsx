import { useRef, useState } from "react";
import { Image, Platform, Pressable, Text, View } from "react-native";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { SidebarArtwork } from "./sidebar-artwork";
import { StatusDot, WorkspaceStatusMark, type SidebarIcon } from "./sidebar-status";
import type { statusPalette } from "./status-colors";

// Paseo keys its generated initials by project identity, including cross-host equivalents.
const identityColors = ["#7a6aa8", "#3d7ea6", "#388068", "#a4673a", "#b05c80", "#6a70b8", "#368080", "#b06260", "#8f7838", "#5179b0"];
export const projectTileSize = 20;
export const sidebarIconGap = 8;
export const workspaceTreeAxis = sidebarIconGap + projectTileSize / 2;
export function projectColor(key: string) {
  let hash = 0;
  for (const c of key) hash = (31 * hash + c.charCodeAt(0)) >>> 0;
  return identityColors[hash % identityColors.length];
}

export function ProjectTile(p: {
  name: string; projectName: string; identity: string; image?: string | null; status: WorkspaceIndicator; label: string;
  selected: boolean; expanded: boolean; expandable: boolean; top: number; backdrop: string;
  nested?: boolean;
  colors: PluginTheme["colors"]; palette: ReturnType<typeof statusPalette>; Icon: SidebarIcon; onPress: () => void;
}) {
  const [hover, setHover] = useState(false), [focus, setFocus] = useState(false);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const pressAction = useRef<(() => void) | null>(null);
  const arrow = p.expandable && (p.expanded || hover || focus);
  const hasImage = !!p.image && failedImage !== p.image;
  // The art and the hover arrow share the Figma button mask; its status badge overhangs that mask.
  const mark = <View pointerEvents="none" testID="coco-project-tile"
    style={{ position: "absolute", left: sidebarIconGap, top: p.top, width: projectTileSize, height: projectTileSize }}>
    {p.nested && !arrow ? <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      {p.status === "done" ? <StatusDot color={p.palette.idle}/> :
        <WorkspaceStatusMark status={p.status} label={p.label} color={p.palette[p.status]} dim={p.palette.dim} backdrop={p.backdrop} size={12} Icon={p.Icon}/>}
    </View> : <View testID="coco-project-mask" style={{ width: "100%", height: "100%", borderRadius: 7, overflow: "hidden",
      alignItems: "center", justifyContent: "center", backgroundColor: arrow || hasImage ? p.colors.surface2 : projectColor(p.identity) }}>
      {arrow ? <SidebarArtwork name="down" size={10} sideways={!p.expanded} Icon={p.Icon}/> :
        hasImage ? <Image accessibilityLabel={p.projectName + " 项目图标"} source={{ uri: p.image! }} resizeMode="cover"
          style={{ width: "100%", height: "100%" }} onError={() => setFailedImage(p.image ?? null)}/> :
          <Text style={{ color: "#fff", fontSize: 11, lineHeight: 16, fontWeight: "600" }}>{Array.from(p.projectName.trim())[0]?.toUpperCase()}</Text>}
    </View>}
    {!p.nested && !arrow && p.status !== "done" && <View testID="coco-project-corner" style={{ position: "absolute", right: -6, bottom: p.selected ? -7 : -5 }}>
      <WorkspaceStatusMark status={p.status} label={p.label} color={p.palette[p.status]} dim={p.palette.dim} backdrop={p.backdrop} Icon={p.Icon}/>
    </View>}
  </View>;
  const hitArea = { width: sidebarIconGap * 2 + projectTileSize, alignSelf: "stretch" } as const;
  return <Pressable accessibilityRole="button" accessibilityLabel={p.expandable ? (p.expanded ? "收起" : "展开") + p.name : "打开项目工作区 " + p.name}
    accessibilityState={p.expandable ? { expanded: p.expanded } : undefined}
    onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)} onFocus={e => { const target = e.currentTarget as unknown as HTMLElement; setFocus(Platform.OS !== "web" || !!target.matches?.(":focus-visible")); }} onBlur={() => setFocus(false)}
    onPressIn={() => { pressAction.current = p.onPress; }}
    onPressOut={() => {
      const action = pressAction.current;
      requestAnimationFrame(() => { if (pressAction.current === action) pressAction.current = null; });
    }}
    onPress={() => {
      // Project configuration may arrive between press-in and click. Honor the action that was pressed.
      const action = pressAction.current ?? p.onPress;
      pressAction.current = null;
      action();
    }} style={hitArea}>
    {mark}
  </Pressable>;
}
