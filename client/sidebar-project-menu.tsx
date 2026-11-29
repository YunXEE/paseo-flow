import { useEffect, useRef, useState, type RefObject } from "react";
import { Alert, Modal, Platform, Pressable, Text, useWindowDimensions, View, type PressableStateCallbackType } from "react-native";
import { useSidebarLook } from "./sidebar-rows";
import type { SidebarIconName } from "./sidebar-status";

type ProjectAction = () => void | Promise<void>;
export type ProjectMenuActions = {
  scope?: string;
  openInNewWindow?: ProjectAction;
  openInFileManager?: ProjectAction;
  remove(): Promise<void>;
};
export type ProjectMenuSelection = {
  name: string; actions: ProjectMenuActions;
  anchor: { x: number; top: number; bottom: number; align: "start" | "end" };
  trigger: RefObject<View | null>;
};
export type OpenProjectMenu = (selection: ProjectMenuSelection) => void;

// Same platform dispatch as Paseo's confirm-dialog.ts.
async function confirmRemoval(name: string, scope?: string): Promise<boolean> {
  const title = "移除项目";
  const message = `从 Paseo 移除「${name}」及其工作区？磁盘文件会保留。${scope ? "\n主机：" + scope : ""}`;
  if (Platform.OS !== "web") {
    return new Promise(resolve => Alert.alert(title, message, [
      { text: "取消", style: "cancel", onPress: () => resolve(false) },
      { text: "移除", style: "destructive", onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }));
  }
  const desktop = (window as Window & { paseoDesktop?: { dialog?: { ask?: (message: string,
    options: { title: string; okLabel: string; cancelLabel: string; kind: "warning" }) => Promise<boolean> } } }).paseoDesktop;
  (document.activeElement as HTMLElement | null)?.blur?.();
  if (desktop?.dialog?.ask) return desktop.dialog.ask(message, { title, okLabel: "移除", cancelLabel: "取消", kind: "warning" });
  return window.confirm(title + "\n\n" + message);
}

// Mirrors the sidebar project actions in Paseo 0.18.1. The plugin owns the menu;
// the mounted selection keeps the same host targets throughout confirmation.
export function ProjectMenu({ selection, onClose }: { selection: ProjectMenuSelection; onClose(): void }) {
  const { name, actions, anchor, trigger } = selection;
  const { c, Icon, compact } = useSidebarLook();
  const { width, height } = useWindowDimensions();
  const [pending, setPending] = useState(""), [error, setError] = useState("");
  const inFlight = useRef(false), menu = useRef<View>(null);
  const [menuHeight, setMenuHeight] = useState(0);
  const close = () => {
    if (inFlight.current) return;
    onClose();
    if (Platform.OS === "web") requestAnimationFrame(() => trigger.current?.focus());
  };
  async function invoke(action: ProjectAction, label: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(label);
    try {
      await action();
      inFlight.current = false;
      close();
    } catch (cause) {
      inFlight.current = false;
      setPending("");
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const root = menu.current as unknown as HTMLElement | null;
    if (!root) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    items[0]?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const index = items.indexOf(root.ownerDocument.activeElement as HTMLElement);
      items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    };
    root.addEventListener("keydown", key);
    return () => root.removeEventListener("keydown", key);
  }, [error]);
  function item(label: string, icon: SidebarIconName, press: () => void, testID?: string) {
    return <Pressable accessibilityRole="menuitem" accessibilityLabel={label} testID={testID} disabled={!!pending} onPress={press}
      style={({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => ({ minHeight: compact ? 44 : 30,
        flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 8, borderRadius: 5,
        backgroundColor: pressed || hovered ? c.surface2 : "transparent" })}>
      <Icon name={icon} size={14} color={c.foregroundMuted}/>
      <Text style={{ color: c.foreground, fontSize: 13 }}>{label}</Text>
    </Pressable>;
  }
  const errorMessage = !!error && <Text accessibilityRole="alert" style={{ padding: 6, color: c.statusDanger, fontSize: 13 }}>{error}</Text>;
  const menuWidth = Math.min(220, width - 16);
  const menuTop = anchor.bottom + 4 + menuHeight <= height - 8 ? anchor.bottom + 4 : Math.max(8, anchor.top - 4 - menuHeight);
  const left = anchor.align === "end" || anchor.x + menuWidth > width - 8 ? anchor.x - menuWidth : anchor.x;
  const panel = { backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border, borderRadius: 8 } as const;
  return <Modal transparent visible onRequestClose={close} statusBarTranslucent>
    <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 16 }}>
      <Pressable accessible={false} focusable={false} onPress={close} style={{ position: "absolute", inset: 0,
        backgroundColor: compact ? "#0006" : "transparent" }}/>
      <View ref={menu} accessibilityRole="menu" accessibilityViewIsModal accessibilityLabel="项目操作" testID="coco-project-menu"
        onLayout={e => setMenuHeight(e.nativeEvent.layout.height)}
        style={{ ...panel, position: "absolute", padding: 4, ...(compact ? { bottom: 8, left: 8, right: 8 } :
          { top: menuTop, width: menuWidth, left: Math.max(8, Math.min(left, width - menuWidth - 8)) }) }}>
        {compact && <Text style={{ color: c.foregroundMuted, padding: 8, fontSize: 13 }}>项目操作</Text>}
        {error ? <>{errorMessage}{item("关闭", "ChevronLeft", close)}</> : <>
          {actions.openInNewWindow && item("在新窗口中打开", "ExternalLink", () => void invoke(actions.openInNewWindow!, "open"))}
          {actions.openInFileManager && item("在文件管理器中打开", "Folder", () => void invoke(actions.openInFileManager!, "open"))}
          {item(pending === "remove" ? "正在移除…" : "移除项目", "Trash2", () => void invoke(async () => {
            if (await confirmRemoval(name, actions.scope)) await actions.remove();
          }, "remove"), "coco-project-remove")}
        </>}
      </View>
    </View>
  </Modal>;
}
