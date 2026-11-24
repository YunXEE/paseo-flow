import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, TextInput, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { MoveActions } from "./sidebar-directory";

export type WorkspaceActions = {
  pinned: boolean; pin(): Promise<void>; rename(title: string): Promise<void>; copy(): Promise<void>; archive(): Promise<void>; moves?: MoveActions;
};

// The custom-view SDK exposes workspace actions individually. Keep the overflow in its own hit target.
export function WorkspaceMenu({ name, colors: c, actions, onClose }: {
  name: string; colors: PluginTheme["colors"]; actions: WorkspaceActions; onClose(): void;
}) {
  const [edit, setEdit] = useState<"rename" | "archive" | null>(null), [title, setTitle] = useState(name);
  const [error, setError] = useState(""), [working, setWorking] = useState(false);
  const ref = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const root = ref.current as unknown as HTMLElement | null;
    if (!root) return;
    function dismiss(e: PointerEvent) {
      const target = e.target as HTMLElement;
      if (!root?.contains(target) && target.closest?.("[aria-label]")?.getAttribute("aria-label") !== name + "更多操作") onClose();
    }
    function escape(e: KeyboardEvent) { if (e.key === "Escape") onClose(); }
    const doc = root.ownerDocument;
    doc.addEventListener("pointerdown", dismiss);
    doc.addEventListener("keydown", escape);
    return () => { doc.removeEventListener("pointerdown", dismiss); doc.removeEventListener("keydown", escape); };
  }, [name, onClose]);
  async function perform(action: () => Promise<void>) {
    if (working) return;
    setWorking(true);
    try { await action(); onClose(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setWorking(false); }
  }
  const item = (label: string, press: () => void, danger = false) => <Pressable key={label} accessibilityRole="button"
    accessibilityLabel={label} disabled={working} onPress={press} style={{ paddingHorizontal: 10, paddingVertical: 5 }}>
    <Text style={{ color: danger ? c.statusDanger : c.foreground, fontSize: 12 }}>{label}</Text></Pressable>;
  return <View ref={ref} testID="coco-workspace-menu" accessibilityLabel={name + "的菜单"} style={{ position: "absolute", right: 8, top: 25, minWidth: 136,
    padding: 4, borderWidth: 1, borderColor: c.border, borderRadius: 8, backgroundColor: c.surface1, zIndex: 5 }}>
    {edit === "rename" ? <>
      <TextInput autoFocus accessibilityLabel="工作区新名称" value={title} onChangeText={setTitle}
        onSubmitEditing={() => void perform(() => actions.rename(title.trim()))}
        style={{ minWidth: 148, padding: 5, color: c.foreground, fontSize: 12 }}/>
      {item("保存名称", () => void perform(() => actions.rename(title.trim())))}
      {item("取消", onClose)}
    </> : edit === "archive" ? <>
      <Text style={{ fontSize: 12, margin: 6, color: c.foreground }}>归档{name}？</Text>
      {item("确认归档", () => void perform(actions.archive), true)}{item("取消", onClose)}
    </> : <>
      {item("重命名", () => setEdit("rename"))}
      {item(actions.pinned ? "取消置顶" : "置顶", () => void perform(actions.pin))}
      {actions.moves?.up && item("上移工作区", () => { actions.moves?.up?.(); onClose(); })}
      {actions.moves?.down && item("下移工作区", () => { actions.moves?.down?.(); onClose(); })}
      {item("复制工作区路径", () => void perform(actions.copy))}
      {item("归档工作区", () => setEdit("archive"), true)}
    </>}
    {!!error && <Text accessibilityRole="alert" style={{ color: c.statusDanger, fontSize: 11, padding: 5 }}>{error}</Text>}
  </View>;
}
