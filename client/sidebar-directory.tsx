import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Image, Platform, Pressable, Text, View } from "react-native";
import { projectColor, projectTileSize } from "./sidebar-project-tile";
import { SidebarGroup, useSidebarLook } from "./sidebar-rows";
import { ProjectMenu, type OpenProjectMenu, type ProjectMenuActions, type ProjectMenuSelection } from "./sidebar-project-menu";
import { statusLabels, SidebarRowStatusMark } from "./sidebar-status";
import { projectStatusPriority, reorder, toggleKey, type DirectoryRow, type DirectorySection, type SidebarDisplay, type SidebarProject } from "./sidebar-display";

export interface MoveActions { up?: () => void; down?: () => void }
export function ProjectImage({ name, identity, image, size = projectTileSize }: { name: string; identity: string; image?: string | null; size?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = image && image !== failed;
  return <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center",
    borderRadius: size / 4, overflow: "hidden", backgroundColor: showImage ? "transparent" : projectColor(identity) }}>
    {showImage ? <Image source={{ uri: image }} resizeMode="cover" accessibilityLabel={name + " 项目图标"} onError={() => setFailed(image)}
      style={{ width: size, height: size }}/> : <Text style={{ color: "#fff", fontSize: Math.round(size * 0.55), fontWeight: "600" }}>{Array.from(name)[0]?.toUpperCase()}</Text>}
  </View>;
}

function ProjectSection({ section, collapsed, icon, onToggle, onNew, actions, onOpenMenu, children }: {
  section: DirectorySection; collapsed: boolean; icon: ReactNode; onToggle(): void; onNew?: () => void;
  actions?: ProjectMenuActions; onOpenMenu: OpenProjectMenu; children: ReactNode;
}) {
  const { c, style, Icon, touch, compact, statusColors } = useSidebarLook();
  const [hover, setHover] = useState(false), [focused, setFocused] = useState(false);
  const header = useRef<View>(null), trigger = useRef<View>(null);
  const name = section.project!.name;
  const open = useCallback((at?: ProjectMenuSelection["anchor"]) => {
    if (!actions) return;
    const show = (anchor: ProjectMenuSelection["anchor"]) => onOpenMenu({ name, actions, anchor, trigger });
    if (at) show(at);
    else trigger.current?.measureInWindow((x, y, width, height) => show({ x: x + width, top: y, bottom: y + height, align: "end" }));
  }, [actions, name, onOpenMenu]);
  useEffect(() => {
    if (Platform.OS !== "web" || !actions) return;
    const row = header.current as unknown as HTMLElement | null;
    if (!row) return;
    const context = (event: MouseEvent) => {
      event.preventDefault();
      open(event.clientX || event.clientY ? { x: event.clientX, top: event.clientY, bottom: event.clientY, align: "start" } : undefined);
    };
    row.addEventListener("contextmenu", context);
    return () => row.removeEventListener("contextmenu", context);
  }, [actions, open]);
  const signal = collapsed && projectStatusPriority.find(s => section.rows.some(r => r.status === s));
  const showActions = hover || focused || touch || compact;
  return <View testID="coco-project-section" style={{ marginTop: 3 }}>
    <View ref={header} testID="coco-project-header" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}
      style={{ minHeight: 40, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 4 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={name + " 项目"} accessibilityState={{ expanded: !collapsed }} onPress={onToggle}
        onLongPress={Platform.OS !== "web" && actions ? () => open() : undefined}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 }}>
        <View style={{ width: projectTileSize, height: projectTileSize, alignItems: "center", justifyContent: "center" }}>
          {hover || focused ? <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} color={c.foregroundMuted} size={14}/> : icon}
          {signal && !hover && !focused && <View style={{ position: "absolute", right: -3, bottom: -3 }}>
            <SidebarRowStatusMark status={signal} label={statusLabels[signal]} color={statusColors[signal]} size={10} Icon={Icon} dim={statusColors.dim} backdrop={c.surface0}/>
          </View>}
        </View>
        <Text numberOfLines={1} ellipsizeMode="tail" style={{ flex: 1, color: c.foregroundMuted, fontSize: style.fontSize }}>{name}</Text>
      </Pressable>
      {onNew && <Pressable accessibilityRole="button" accessibilityLabel={name + " 新建工作区"} onPress={onNew}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} style={{ padding: 5, opacity: showActions ? 1 : 0 }}>
        <Icon name="Plus" size={15} color={c.foregroundMuted}/>
      </Pressable>}
      {actions && <Pressable ref={trigger} testID="coco-project-menu-trigger" accessibilityRole="button" accessibilityLabel={name + " 项目操作"}
        aria-haspopup="menu" onPress={() => open()} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{ padding: 5, opacity: showActions ? 1 : 0 }}>
        <Icon name="EllipsisVertical" size={15} color={c.foregroundMuted}/>
      </Pressable>}
    </View>
    {!collapsed && children}
  </View>;
}

function SortableRow({ rowKey, onMove, project = false, children }: { rowKey: string; onMove: (from: string, to: string) => void; project?: boolean; children: ReactNode }) {
  const ref = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const row = (ref.current as unknown as HTMLElement)?.querySelector<HTMLElement>(project ? '[data-testid="coco-project-header"]' : '[data-testid="coco-workspace-row"]');
    if (!row) return;
    const format = project ? "application/x-coco-project" : "application/x-coco-workspace";
    const start = (e: DragEvent) => { if (e.dataTransfer) { e.dataTransfer.setData(format, rowKey); e.dataTransfer.effectAllowed = "move"; } };
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes(format)) e.preventDefault(); };
    const drop = (e: DragEvent) => { const from = e.dataTransfer?.getData(format); if (from) { e.preventDefault(); onMove(from, rowKey); } };
    row.draggable = true;
    row.addEventListener("dragstart", start); row.addEventListener("dragover", over); row.addEventListener("drop", drop);
    return () => { row.draggable = false; row.removeEventListener("dragstart", start); row.removeEventListener("dragover", over); row.removeEventListener("drop", drop); };
  }, [rowKey, onMove, project]);
  return <View ref={ref}>{children}</View>;
}

type DirectoryProps = {
  sections: DirectorySection[];
  onDisplay: (patch: Partial<SidebarDisplay>) => void;
  renderRow: (row: DirectoryRow, inProject: boolean, moves?: MoveActions) => ReactNode;
  renderIcon: (project: SidebarProject) => ReactNode;
  onCreate: (project: SidebarProject) => (() => void) | undefined;
  projectActions?: (project: SidebarProject) => ProjectMenuActions | undefined;
};

export function SidebarDirectory(props: DirectoryProps) {
  const [menu, setMenu] = useState<ProjectMenuSelection | null>(null);
  const pinned = useRef<DirectoryProps | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [,refresh] = useState(0);
  const frame = useRef<number | null>(null);
  const release = useCallback(() => {
    if (!pinned.current || frame.current !== null) return;
    // The browser dispatches click after pointerup. Keep the original row mounted through both.
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const changed = pinned.current !== latest.current;
      pinned.current = null;
      if (changed) refresh(version => version + 1);
    });
  }, []);
  function hold() {
    if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null; }
    // Hold the current render through the click. A steady list needs no render on press or release.
    pinned.current ??= props;
  }
  useEffect(() => {
    // Mouse-up can land outside the sidebar, or a drag can finish outside the window.
    if (Platform.OS === "web") {
      window.addEventListener("pointerup", release, true);
      window.addEventListener("pointercancel", release, true);
      window.addEventListener("dragend", release, true);
      window.addEventListener("blur", release);
    }
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      if (Platform.OS !== "web") return;
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("dragend", release, true);
      window.removeEventListener("blur", release);
    };
  }, [release]);
  return <View testID="coco-sidebar-directory" onPointerDown={e => { if (e.nativeEvent.button === 0 && e.nativeEvent.isPrimary !== false) hold(); }}
    onTouchStart={Platform.OS !== "web" ? hold : undefined} onTouchEnd={release} onTouchCancel={release}>
    <DirectoryContents {...(pinned.current ?? props)} onOpenMenu={setMenu}/>
    {menu && <ProjectMenu selection={menu} onClose={() => setMenu(null)}/>}
  </View>;
}

function DirectoryContents({ sections, onDisplay, renderRow, renderIcon, onCreate, projectActions, onOpenMenu }: DirectoryProps & { onOpenMenu: OpenProjectMenu }) {
  const { display, c, Icon } = useSidebarLook();
  if (!sections.length) return <View style={{ padding: 12, gap: 6 }}>
    <Text style={{ color: c.foregroundMuted }}>{display.hostFilters.length || display.projectFilters.length ? "没有匹配的工作区" : "暂无工作区"}</Text>
    {(!!display.hostFilters.length || !!display.projectFilters.length) && <Pressable accessibilityRole="button" onPress={() => onDisplay({ hostFilters: [], projectFilters: [] })}>
      <Text style={{ color: c.accent }}>清除筛选</Text></Pressable>}
  </View>;
  return <>{sections.map(group => {
    const inProject = group.kind === "project", manual = inProject && display.sort === "manual";
    const move = (from: string, to: string) => {
      const keys = group.rows.map(w => w.key), next = reorder(keys, from, to, display.order[group.key]);
      if (next !== keys) onDisplay({ order: { ...display.order, [group.key]: next } });
    };
    const nodes = <View style={{ rowGap: 10 }}>
      {group.rows.map((row, i) => {
        if (!manual) return <View key={row.key}>{renderRow(row, inProject)}</View>;
        const up = i > 0 ? () => move(row.key, group.rows[i - 1].key) : undefined;
        const down = i < group.rows.length - 1 ? () => move(row.key, group.rows[i + 1].key) : undefined;
        return <SortableRow key={row.key} rowKey={row.key} onMove={move}>{renderRow(row, true, { up, down })}</SortableRow>;
      })}
    </View>;
    if (!group.project) return <SidebarGroup key={group.key} status={group.status} count={group.rows.length} title={group.status ? statusLabels[group.status] : "已置顶"}>{nodes}</SidebarGroup>;
    const create = onCreate(group.project);
    return <SortableRow key={group.key} rowKey={group.key} project onMove={(from, to) => {
      const keys = sections.filter(s => s.project).map(s => s.key);
      const next = reorder(keys, from, to, display.projectOrder);
      if (next !== keys) onDisplay({ projectOrder: next });
    }}><ProjectSection section={group} collapsed={display.collapsedProjects.includes(group.key)} icon={renderIcon(group.project)}
      onToggle={() => onDisplay({ collapsedProjects: toggleKey(display.collapsedProjects, group.key) })} onNew={create}
      actions={projectActions?.(group.project)} onOpenMenu={onOpenMenu}>
      {group.rows.length ? nodes : create && <Pressable accessibilityRole="button" accessibilityLabel="新建 workspace" onPress={create}
        style={{ minHeight: 34, paddingLeft: 11, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Icon name="Plus" size={13} color={c.foregroundMuted}/>
        <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>新建 workspace</Text>
      </Pressable>}
    </ProjectSection></SortableRow>;
  })}</>;
}
