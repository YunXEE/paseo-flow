import { useEffect, useState } from "react";
import type { PluginTheme } from "@getpaseo/plugin";
import type { SidebarIcon } from "./sidebar-status";
import { MenuField, MenuLabel, MenuRow, Popover, type Anchor } from "./popover";
import { tr, trText } from "./i18n";

export type WorkspaceActions = {
  pinned: boolean; pin(): Promise<void>; rename(title: string): Promise<void>; copy?(): Promise<void>; archive(): Promise<void>;
};

/**
 * A workspace row's ⋯ menu, laid out as Paseo's own: copy the path, rename, pin, archive, each with its 14pt glyph.
 * Rename turns the menu into a field and its two answers. The custom-view SDK exposes these actions one by one.
 */
export function WorkspaceMenu({ name, colors: c, Icon, actions, open, anchor, touch, onClose }: {
  name: string; colors: PluginTheme["colors"]; Icon: SidebarIcon; actions: WorkspaceActions; open: boolean; anchor: Anchor; touch: boolean; onClose(): void;
}) {
  const [renaming, setRenaming] = useState(false), [title, setTitle] = useState(name);
  const [error, setError] = useState(""), [working, setWorking] = useState<string | null>(null);
  useEffect(() => { if (open) { setRenaming(false); setTitle(name); setError(""); } }, [open, name]);
  async function perform(label: string, action: () => Promise<void>) {
    if (working) return;
    setWorking(label);
    try { await action(); onClose(); } catch (e) { setError(trText(e instanceof Error ? e.message : String(e))); }
    finally { setWorking(null); }
  }
  const glyph = (name: "Copy" | "Pencil" | "Pin" | "PinOff" | "Archive") => <Icon name={name} size={14} color={c.foregroundMuted}/>;
  const row = (label: string, leading: ReturnType<typeof glyph> | undefined, press: () => void) => <MenuRow key={label} c={c} Icon={Icon} touch={touch}
    label={working === label ? label + "…" : label} accessibilityLabel={label} leading={leading} disabled={!!working} onPress={press}/>;
  const copy = actions.copy;
  const save = () => void perform(tr("保存名称"), () => actions.rename(title.trim()));
  return <Popover c={c} open={open} onClose={onClose} anchor={anchor} align="end" width={260} label={tr("{name}的菜单",{name})} testID="coco-workspace-menu"
    footer={!!error && <MenuLabel c={c} tone={c.statusDanger}>{error}</MenuLabel>}>
    {renaming ? <>
      <MenuField c={c} autoFocus label={tr("工作区新名称")} value={title} onChangeText={setTitle} onSubmit={save}/>
      {row(tr("保存名称"), undefined, save)}
      {row(tr("取消"), undefined, onClose)}
    </> : <>
      {copy && row(tr("复制工作区路径"), glyph("Copy"), () => void perform(tr("复制工作区路径"), copy))}
      {row(tr("重命名"), glyph("Pencil"), () => setRenaming(true))}
      {row(actions.pinned ? tr("取消置顶") : tr("置顶"), glyph(actions.pinned ? "PinOff" : "Pin"), () => void perform(actions.pinned ? tr("取消置顶") : tr("置顶"), actions.pin))}
      {row(tr("归档工作区"), glyph("Archive"), () => void perform(tr("归档工作区"), actions.archive))}
    </>}
  </Popover>;
}
