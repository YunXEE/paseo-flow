import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Platform, Pressable, ScrollView, Text, View, type PressableStateCallbackType } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { toggleKey, type Choice, type SidebarDisplay, type SidebarProject } from "./sidebar-display";
import type { SidebarIcon, SidebarIconName } from "./sidebar-status";

const titles = { root: "显示偏好", grouping: "分组", sort: "排序", title: "标题", show: "显示",
  checks: "检查", hostFilters: "主机", projectFilters: "项目" } as const;
type Page = keyof typeof titles;
const groupingLabels = { project: "项目", status: "状态" };
const sortLabels = { manual: "手动", created: "创建时间", lastPrompt: "最近提示词" };
const titleLabels = { title: "标题", branch: "分支名称" };
const checkLabels = { iconAndText: "图标和文字", icon: "仅图标", none: "隐藏" };
const facts = [
  ["branch", "分支", "GitBranch"], ["project", "项目", "Folder"], ["host", "主机", "Server"],
  ["changeRequest", "拉取请求", "GitPullRequest"], ["services", "服务", "Globe"],
] as const;
export type DisplayControl = {
  display: SidebarDisplay; onDisplay: (patch: Partial<SidebarDisplay>) => void;
  hosts: readonly (Choice & { online?: boolean })[]; projects: readonly SidebarProject[];
  renderProjectIcon: (project: SidebarProject, size: number) => ReactNode; busy?: boolean; error?: string | null;
};
export function DisplayMenu({ colors: c, Icon, display: d, onDisplay, hosts, projects, renderProjectIcon, busy, error,
  close, trigger, compact, onSettings }: DisplayControl & {
  colors: PluginTheme["colors"]; Icon: SidebarIcon; close: () => void; trigger: RefObject<View | null>;
  compact: boolean; onSettings: () => void;
}) {
  const [page, setPage] = useState<Page>("root");
  const ref = useRef<View>(null);
  const parent = page === "checks" ? "show" : "root";
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const root = ref.current as unknown as HTMLElement | null;
    if (!root) return;
    const doc = root.ownerDocument;
    const buttons = () => Array.from(root.querySelectorAll<HTMLElement>('[role="menuitem"],[role="checkbox"]'));
    buttons()[0]?.focus();
    function outside(e: PointerEvent) {
      const target = e.target as Node;
      if (!root!.contains(target) && !(trigger.current as unknown as HTMLElement)?.contains(target)) close();
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (page === "root") close(); else setPage(parent); return; }
      if (!root!.contains(doc.activeElement)) return;
      if (e.key === "ArrowLeft" && page !== "root") { e.preventDefault(); setPage(parent); return; }
      const options = buttons(), i = options.indexOf(doc.activeElement as HTMLElement);
      if (e.key === "ArrowRight") { const item = options[i]; if (item?.getAttribute("aria-haspopup")) { e.preventDefault(); item.click(); } return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      options[(i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length]?.focus();
    }
    doc.addEventListener("pointerdown", outside); doc.addEventListener("keydown", key);
    return () => { doc.removeEventListener("pointerdown", outside); doc.removeEventListener("keydown", key); };
  }, [page, parent, close, trigger]);
  function select(patch: Partial<SidebarDisplay>, finish = true) { onDisplay(patch); if (finish) close(); }
  function item(label: string, action: () => void, opt: {
    icon?: SidebarIconName; leading?: ReactNode; checked?: boolean; next?: boolean; value?: string; id?: string;
  } = {}) {
    return <Pressable key={opt.id ?? label} testID={opt.id} accessibilityRole={opt.checked == null ? "menuitem" : "checkbox"}
      accessibilityLabel={label} aria-haspopup={opt.next ? "menu" : undefined}
      accessibilityState={opt.checked == null ? undefined : { checked: opt.checked }}
      disabled={busy && opt.checked != null} onPress={action}
      style={({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => ({ minHeight: compact ? 38 : 29, paddingVertical: 4, paddingHorizontal: 8, gap: 8,
        flexDirection: "row", alignItems: "center", borderRadius: 5, backgroundColor: pressed || hovered ? c.surface2 : "transparent" })}>
      {opt.leading ?? (opt.icon && <Icon name={opt.icon} size={14} color={c.foregroundMuted}/>)}
      <Text numberOfLines={1} style={{ color: c.foreground, flex: 1, fontSize: 13 }}>{label}</Text>
      {!!opt.value && <Text numberOfLines={1} style={{ color: c.foregroundMuted, maxWidth: "54%", fontSize: 12 }}>{opt.value}</Text>}
      {opt.next ? <Icon name="ChevronRight" size={13} color={c.foregroundMuted}/> : opt.checked && <Icon name="Check" size={14} color={c.foreground}/>}
    </Pressable>;
  }
  const sub = (key: Exclude<Page, "root">, value?: string) => item(titles[key], () => setPage(key), { next: true, value, id: "coco-display-" + key });
  const divider = <View style={{ height: 1, marginVertical: 4, backgroundColor: c.border }}/>;
  let body: ReactNode;
  switch (page) {
    case "root": body = <>{sub("grouping", groupingLabels[d.grouping])}{d.grouping === "project" && sub("sort", sortLabels[d.sort])}
      {sub("title", titleLabels[d.title])}{sub("show")}
      {(hosts.length > 1 || projects.length > 1 || !!d.hostFilters.length || !!d.projectFilters.length) && divider}
      {(hosts.length > 1 || !!d.hostFilters.length) && sub("hostFilters", d.hostFilters.length ? String(d.hostFilters.length) : undefined)}
      {(projects.length > 1 || !!d.projectFilters.length) && sub("projectFilters", d.projectFilters.length ? String(d.projectFilters.length) : undefined)}
      {divider}{item("显示后台工作区", () => select({ background: !d.background }, false), { checked: d.background })}
      {item("侧栏样式", () => { close(); onSettings(); })}</>; break;
    case "grouping": body = (["project", "status"] as const).map(k => item(groupingLabels[k],
      () => select({ grouping: k }), { icon: k === "project" ? "Folder" : "CircleDashed", checked: d.grouping === k })); break;
    case "sort": body = (["manual", "created", "lastPrompt"] as const).map(k => item(sortLabels[k], () => select({ sort: k }), { checked: d.sort === k })); break;
    case "title": body = (["title", "branch"] as const).map(k => item(titleLabels[k], () => select({ title: k }),
      { icon: k === "title" ? "Type" : "GitBranch", checked: d.title === k })); break;
    case "show": body = <>{facts.map(([key, label, icon]) => item(label, () => select({ [key]: !d[key] }, false), { icon, checked: d[key] }))}
      {sub("checks", checkLabels[d.checks])}{divider}
      {(["diff", "timestamp"] as const).map(k => item(k === "diff" ? "差异统计" : "最近活动",
        () => select({ trailing: d.trailing === k ? "none" : k }, false), { icon: k === "diff" ? "Diff" : "Clock", checked: d.trailing === k }))}</>; break;
    case "checks": body = (["iconAndText", "icon", "none"] as const).map(k => item(checkLabels[k], () => select({ checks: k }),
      { icon: k === "iconAndText" ? "Captions" : k === "icon" ? "CircleCheck" : "EyeOff", checked: d.checks === k })); break;
    case "hostFilters":
    case "projectFilters": {
      const options = page === "hostFilters" ? hosts : projects, keys = d[page].filter(k => options.some(o => o.key === k));
      body = <>{item(page === "hostFilters" ? "所有主机" : "所有项目", () => select({ [page]: [] }, false), { checked: !keys.length })}{divider}
        {options.map(o => item(o.name, () => select({ [page]: toggleKey(keys, o.key) }, false), {
          id: "coco-filter-" + o.key, checked: keys.includes(o.key), leading: "placements" in o ? renderProjectIcon(o, 14) :
            <View style={{ width: 14, alignItems: "center" }}><View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: o.online ? c.statusSuccess : c.foregroundMuted }}/></View>,
        }))}</>; break;
    }
  }
  return <View pointerEvents="box-none" style={{ position: "absolute", zIndex: 30, top: 0, bottom: 0, left: 0, right: 0 }}>
    <Pressable accessible={false} onPress={close} style={{ position: "absolute", inset: 0, backgroundColor: compact ? "#0005" : "transparent" }}/>
    <View ref={ref} accessibilityRole="menu" accessibilityLabel={titles[page]} testID="coco-display-menu"
      style={{ position: "absolute", ...(compact ? { bottom: 4, left: 4, right: 4 } : { top: 35, right: 8, width: 232, maxWidth: "96%" }),
        maxHeight: "85%", padding: 4, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1 }}>
      {page !== "root" && item(titles[page], () => setPage(parent), { icon: "ChevronLeft", id: "coco-menu-back" })}
      <ScrollView keyboardShouldPersistTaps="handled">{body}</ScrollView>
      {!!error && <Text accessibilityRole="alert" style={{ color: c.statusDanger, fontSize: 12 }}>{error}</Text>}
    </View>
  </View>;
}
