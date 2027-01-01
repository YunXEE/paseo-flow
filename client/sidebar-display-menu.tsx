import { createRef, useEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import { View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { toggleKey, type Choice, type SidebarDisplay, type SidebarProject } from "./sidebar-display";
import type { SidebarIcon, SidebarIconName } from "./sidebar-status";
import { MenuLabel, MenuRow, MenuSeparator, PopoverLayer, PopoverSurface, useHoverIntent } from "./popover";
import { tr } from "./i18n";

const titles = { root: "显示偏好", grouping: "分组", title: "标题", show: "显示",
  checks: "检查", hostFilters: "主机", projectFilters: "项目" } as const;
type Page = Exclude<keyof typeof titles, "root">;
const pages = ["grouping", "title", "show", "checks", "hostFilters", "projectFilters"] as const satisfies readonly Page[];
// 「检查」 opens from inside 「显示」; every other page opens from the root.
const depthOf = (page: Page) => page === "checks" ? 1 : 0;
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
/**
 * The sidebar's display preferences, laid out as Paseo's own menu: 232 wide and aligned to the end of its trigger. On a
 * wide screen each page opens as a submenu beside its row, by hover or by press. On a phone the menu is a sheet whose
 * pages replace one another under a back row.
 */
export function DisplayMenu({ colors: c, Icon, display: d, onDisplay, hosts, projects, renderProjectIcon, busy, error,
  open, close, trigger, compact, touch }: DisplayControl & {
  colors: PluginTheme["colors"]; Icon: SidebarIcon; open: boolean; close: () => void; trigger: RefObject<View | null>;
  compact: boolean; touch: boolean;
}) {
  // The open pages, outermost first: one at most from each depth.
  const [path, setPath] = useState<Page[]>([]);
  useEffect(() => { if (open) setPath([]); }, [open]);
  const anchors = useMemo(() => Object.fromEntries(pages.map(page => [page, createRef<View>()])) as Record<Page, RefObject<View | null>>, []);
  const openSub = (page: Page) => setPath(p => [...p.slice(0, depthOf(page)), page]);
  const closeFrom = (depth: number) => setPath(p => p.length > depth ? p.slice(0, depth) : p);
  const hover = useHoverIntent(id => openSub(id as Page), closeFrom);
  const back = () => { if (!path.length) return false; setPath(p => p.slice(0, -1)); return true; };
  function select(patch: Partial<SidebarDisplay>, finish = true) { onDisplay(patch); if (finish) close(); }
  function option(label: string, action: () => void, opt: { icon?: SidebarIconName; leading?: ReactNode; checked?: boolean; id?: string } = {}) {
    return <MenuRow key={opt.id ?? label} c={c} Icon={Icon} touch={touch} testID={opt.id} label={label} selected={opt.checked}
      disabled={busy && opt.checked != null} onPress={action}
      leading={opt.leading ?? (opt.icon && <Icon name={opt.icon} size={14} color={c.foregroundMuted}/>)}/>;
  }
  function sub(page: Page, opt: { value?: string; indicator?: boolean; icon?: SidebarIconName } = {}) {
    const depth = depthOf(page);
    return <MenuRow key={page} c={c} Icon={Icon} touch={touch} testID={"coco-display-" + page} label={tr(titles[page])} next value={opt.value}
      indicator={opt.indicator} active={path[depth] === page} onPress={() => openSub(page)}
      leading={opt.icon && <Icon name={opt.icon} size={14} color={c.foregroundMuted}/>}
      anchor={compact ? undefined : anchors[page]} onPointerEnter={compact ? undefined : hover.enter(page)} onPointerLeave={compact ? undefined : hover.leave(depth)}/>;
  }
  const filtered = { hostFilters: hosts.length > 1 || !!d.hostFilters.length, projectFilters: projects.length > 1 || !!d.projectFilters.length };
  const root = <>
    {sub("grouping", { value: "Flow" })}
    {sub("title", { value: tr(titleLabels[d.title]) })}
    {sub("show")}
    {(filtered.hostFilters || filtered.projectFilters) && <MenuSeparator c={c}/>}
    {filtered.hostFilters && sub("hostFilters", { indicator: d.hostFilters.length > 0 })}
    {filtered.projectFilters && sub("projectFilters", { indicator: d.projectFilters.length > 0 })}
    <MenuSeparator c={c}/>
    {option(tr("显示后台工作区"), () => select({ background: !d.background }, false), { checked: d.background })}
    {option(tr("显示待归档工作区"), () => select({ archive: !d.archive }, false), { checked: d.archive, id: "coco-display-archive" })}
  </>;
  function body(page: Page): ReactNode {
    switch (page) {
      // The Flow view groups by run only; workspaces outside a run gather in 「其他工作区」.
      case "grouping": return option("Flow", close, { icon: "Route", checked: true });
      case "title": return (["title", "branch"] as const).map(k => option(tr(titleLabels[k]), () => select({ title: k }),
        { icon: k === "title" ? "Type" : "GitBranch", checked: d.title === k }));
      case "show": return <>{facts.map(([key, label, icon]) => option(tr(label), () => select({ [key]: !d[key] }, false), { icon, checked: d[key] }))}
        {sub("checks", { icon: "CircleCheck" })}<MenuSeparator c={c}/>
        {(["diff", "timestamp"] as const).map(k => option(k === "diff" ? tr("差异统计") : tr("最近活动"),
          () => select({ trailing: d.trailing === k ? "none" : k }, false), { icon: k === "diff" ? "Diff" : "Clock", checked: d.trailing === k }))}</>;
      case "checks": return (["iconAndText", "icon", "none"] as const).map(k => option(tr(checkLabels[k]), () => select({ checks: k }),
        { icon: k === "iconAndText" ? "Captions" : k === "icon" ? "CircleCheck" : "EyeOff", checked: d.checks === k }));
      case "hostFilters":
      case "projectFilters": {
        const options = page === "hostFilters" ? hosts : projects, keys = d[page].filter(k => options.some(o => o.key === k));
        return <>{option(page === "hostFilters" ? tr("所有主机") : tr("所有项目"), () => select({ [page]: [] }, false), { checked: !keys.length })}<MenuSeparator c={c}/>
          {options.map(o => option(o.name, () => select({ [page]: toggleKey(keys, o.key) }, false), {
            id: "coco-filter-" + o.key, checked: keys.includes(o.key), leading: "placements" in o ? renderProjectIcon(o, 14) :
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: o.online ? c.statusSuccess : c.foregroundMuted }}/>,
          }))}</>;
      }
    }
  }
  const footer = !!error && <MenuLabel c={c} tone={c.statusDanger}>{error}</MenuLabel>;
  const page = path[path.length - 1];
  return <PopoverLayer open={open} onClose={close} onEscape={() => { if (!back()) close(); }} onBack={back} dim={compact}>
    {compact ? <PopoverSurface c={c} anchor={trigger} sheet label={tr(titles[page ?? "root"])} testID="coco-display-menu" footer={footer}>
      {page && <MenuRow c={c} Icon={Icon} touch={touch} testID="coco-menu-back" label={tr(titles[page])} onPress={() => back()}
        leading={<Icon name="ChevronLeft" size={14} color={c.foregroundMuted}/>}/>}
      {page ? body(page) : root}
    </PopoverSurface> : <>
      <PopoverSurface c={c} anchor={trigger} align="end" width={232} label={tr(titles.root)} testID="coco-display-menu" footer={footer}>{root}</PopoverSurface>
      {path.map((p, depth) => <PopoverSurface key={p} c={c} anchor={anchors[p]} side="right" flip offset={-5} label={tr(titles[p])} testID={"coco-display-menu-" + p}
        onPointerEnter={hover.stay} onPointerLeave={hover.leave(depth)}>{body(p)}</PopoverSurface>)}
    </>}
  </PopoverLayer>;
}
