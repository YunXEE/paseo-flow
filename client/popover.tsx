import { Text, useFlowTheme } from "./flow-theme";
import { createContext, useContext, useEffect, useRef, useState, type JSXElementConstructor, type ReactNode, type Ref, type RefObject } from "react";
import { Animated, Easing, Modal, Platform, Pressable, ScrollView, TextInput, View, useWindowDimensions, type PointerEvent, type PressableStateCallbackType, type ViewStyle } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { borderAccent, statusPalette } from "./status-colors";
import { popoverKeys } from "./web";

// Paseo's menus, built from React Native alone so the sidebar's Node tests can render them. Paseo does not hand its menu
// engine to plugins, so this follows its look and placement: a surface1 card with a translucent border and a soft
// shadow, 4pt from its trigger, flipped to the roomier side when it does not fit, and kept 8pt clear of the window edges.
type Colors = PluginTheme["colors"];
export type Anchor = RefObject<View | null>;
export type Side = "top" | "bottom" | "left" | "right";
export type Align = "start" | "end";
type Rect = { x: number; y: number; width: number; height: number };
type Size = { width: number; height: number };

const enterMs = 150, exitMs = 100, edge = 8;
const nativeDriver = Platform.OS !== "web";
const fill = { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 } as const;
const LayerOpen = createContext(true);

/**
 * The layer every menu opens in. It covers the window, closes on a press outside its surfaces, plays the surfaces out
 * when `open` turns false, and gives the desktop Paseo's menu keys. `onEscape` replaces closing on Escape for a menu
 * that steps out of a submenu first, and `onBack` is ArrowLeft. `dim` shades the window behind a sheet.
 */
export function PopoverLayer({ open, onClose, onEscape, onBack, dim = false, children }: {
  open: boolean; onClose: () => void; onEscape?: () => void; onBack?: () => boolean; dim?: boolean; children: ReactNode;
}) {
  const [shown, setShown] = useState(open);
  const root = useRef<View>(null);
  // A closing menu keeps what it showed while it fades, even after its caller has dropped the data behind it.
  const kept = useRef(children);
  if (open) kept.current = children;
  useEffect(() => {
    if (open) { setShown(true); return; }
    const timer = setTimeout(() => setShown(false), exitMs);
    return () => clearTimeout(timer);
  }, [open]);
  const keys = useRef({ escape: onEscape ?? onClose, back: onBack });
  keys.current = { escape: onEscape ?? onClose, back: onBack };
  useEffect(() => {
    if (!shown || !open) return;
    return popoverKeys(Platform.OS, root.current, { escape: () => keys.current.escape(), back: () => keys.current.back?.() ?? false });
  }, [shown, open]);
  if (!shown && !open) return null;
  return <Modal transparent visible animationType="none" statusBarTranslucent supportedOrientations={["portrait", "landscape"]}
    onRequestClose={Platform.OS === "web" ? undefined : () => keys.current.escape()}>
    <View ref={root} pointerEvents={open ? "auto" : "none"} style={{ flex: 1 }}>
      {/* Not a Pressable, so the window's focus lands on the surface rather than on the backdrop. */}
      <View onStartShouldSetResponder={() => true} onResponderRelease={onClose} style={[fill, dim && { backgroundColor: "#0005" }]}/>
      <LayerOpen.Provider value={open}>{kept.current}</LayerOpen.Provider>
    </View>
  </Modal>;
}

function place(anchor: Rect, size: Size, area: Size, side: Side, align: Align, offset: number, flip: boolean) {
  const above = anchor.y, below = area.height - anchor.y - anchor.height;
  const left = anchor.x, right = area.width - anchor.x - anchor.width;
  let s = side;
  // Flip only into a side that has more room, or a surface taller than the window would just clip somewhere else.
  if (s === "bottom" && below < size.height + offset && above > below) s = "top";
  else if (s === "top" && above < size.height + offset && below > above) s = "bottom";
  else if (flip && s === "right" && right < size.width && left > right) s = "left";
  else if (flip && s === "left" && left < size.width && right > left) s = "right";
  const x = s === "right" ? anchor.x + anchor.width + offset : s === "left" ? anchor.x - size.width - offset
    : align === "start" ? anchor.x : anchor.x + anchor.width - size.width;
  const y = s === "bottom" ? anchor.y + anchor.height + offset : s === "top" ? anchor.y - size.height - offset : anchor.y;
  return { side: s, x: Math.max(edge, Math.min(area.width - size.width - edge, x)), y: Math.max(edge, Math.min(area.height - size.height - edge, y)) };
}

export type SurfaceProps = {
  c: Colors; anchor: Anchor; side?: Side; align?: Align; offset?: number; flip?: boolean;
  /** `"anchor"` makes the surface as wide as its trigger, for a form field's select. */
  width?: number | "anchor"; minWidth?: number; maxHeight?: number; label?: string; testID?: string;
  /** A sheet sits at the bottom of the window at its full width instead of beside its trigger. */
  sheet?: boolean;
  footer?: ReactNode; children: ReactNode; radius?: number;
  onPointerEnter?: (e: PointerEvent) => void; onPointerLeave?: (e: PointerEvent) => void;
};
/** One floating card of a menu, placed against `anchor`. A submenu is a second surface in the same layer. */
export function PopoverSurface({ c, anchor, side = "bottom", align = "start", offset = 4, flip = false, width, minWidth = 180, maxHeight = 440,
  label, testID, sheet = false, footer, children, radius = 8, onPointerEnter, onPointerLeave }: SurfaceProps) {
  const open = useContext(LayerOpen);
  const area = useWindowDimensions();
  const [rect, setRect] = useState<Rect | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const appear = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let live = true;
    const measure = () => anchor.current?.measureInWindow((x, y, w, h) => {
      if (live) setRect(old => old && old.x === x && old.y === y && old.width === w && old.height === h ? old : { x, y, width: w, height: h });
    });
    measure();
    // A submenu's row may still be scaling in with its own surface, so measure it again once that has settled.
    const settle = setTimeout(measure, enterMs + 10);
    return () => { live = false; clearTimeout(settle); };
  }, [anchor, area.width, area.height]);
  const placed = sheet ? { side: "bottom" as Side, x: edge, y: 0 } : rect && size ? place(rect, size, area, side, align, offset, flip) : null;
  const ready = !!placed && (sheet || !!size);
  useEffect(() => {
    if (!ready) return;
    Animated.timing(appear, { toValue: open ? 1 : 0, duration: open ? enterMs : exitMs, easing: Easing.linear, useNativeDriver: nativeDriver }).start();
  }, [ready, open, appear]);
  const cap = Math.max(0, area.width - edge * 2), dim = statusPalette(c).dim;
  const origin = placed ? (placed.side === "top" ? "bottom " : "top ") + (placed.side === "left" || placed.side !== "right" && align === "end" ? "right" : "left") : "top left";
  const position: ViewStyle = sheet ? { left: edge, right: edge, bottom: edge, maxHeight: area.height * 0.8 }
    : { left: placed?.x ?? -9999, top: placed?.y ?? -9999, width: width === "anchor" ? rect?.width : width == null ? undefined : Math.min(width, cap),
      minWidth: Math.min(minWidth, cap), maxWidth: cap, maxHeight: Math.min(maxHeight, area.height - edge * 2) };
  return <Animated.View accessibilityRole="menu" accessibilityLabel={label} testID={testID} tabIndex={-1}
    onLayout={e => { const { width: w, height: h } = e.nativeEvent.layout; setSize(old => old && Math.abs(old.width - w) < 0.5 && Math.abs(old.height - h) < 0.5 ? old : { width: w, height: h }); }}
    onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}
    style={{ position: "absolute", ...position, borderRadius: radius, backgroundColor: c.surface1, outlineWidth: 0,
      shadowColor: "#000", shadowOpacity: dim ? 0.2 : 0.04, shadowRadius: dim ? 8 : 16, shadowOffset: { width: 0, height: 4 }, elevation: dim ? 8 : 4,
      opacity: appear, transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) }], transformOrigin: origin }}>
    <View style={{ flexShrink: 1, minHeight: 0, borderRadius: radius, borderWidth: 1, borderColor: borderAccent(c), overflow: "hidden" }}>
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ paddingVertical: 4 }} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      {footer}
    </View>
  </Animated.View>;
}

/** A menu with one surface: the layer and its card, for every menu without submenus. */
export function Popover({ open, onClose, dim, ...surface }: SurfaceProps & { open: boolean; onClose: () => void; dim?: boolean }) {
  return <PopoverLayer open={open} onClose={onClose} dim={dim}><PopoverSurface {...surface}/></PopoverLayer>;
}

type Glyph = JSXElementConstructor<{ name: "Check" | "ChevronRight"; size: number; color: string }>;
type Interaction = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };
/**
 * One row of a Paseo menu: a 16pt leading slot, a 14pt label with an optional line of detail, then a trailing slot with
 * a check on the current choice, or a submenu's value and arrow. `selected` makes the row a checkbox, `active` keeps the
 * hover fill while its submenu is open, and `touch` gives it a finger's height. `anchor` and the pointer handlers go on
 * a wrapper that spans the surface, for a submenu to open beside.
 */
export function MenuRow({ c, Icon, label, detail, leading, trailing, value, selected, next = false, indicator = false, active = false,
  disabled = false, destructive = false, touch = false, onPress, onHoverIn, accessibilityLabel, testID, anchor, onPointerEnter, onPointerLeave }: {
  c: Colors; Icon: Glyph; label: string; detail?: ReactNode; leading?: ReactNode; trailing?: ReactNode; value?: string; selected?: boolean;
  next?: boolean; indicator?: boolean; active?: boolean; disabled?: boolean; destructive?: boolean; touch?: boolean; onPress: () => void; onHoverIn?: () => void;
  accessibilityLabel?: string; testID?: string; anchor?: Ref<View>; onPointerEnter?: (e: PointerEvent) => void; onPointerLeave?: (e: PointerEvent) => void;
}) {
  const end = trailing ?? (next ? <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, minWidth: 0 }}>
    {!!value && <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foregroundMuted, fontSize: 14, lineHeight: 18 }}>{value}</Text>}
    {indicator && <View testID="coco-menu-indicator" style={{ width: 6, height: 6, borderRadius: 9999, backgroundColor: c.accent }}/>}
    <Icon name="ChevronRight" size={14} color={c.foregroundMuted}/>
  </View> : selected ? <Icon name="Check" size={16} color={c.foregroundMuted}/> : null);
  const row = <Pressable testID={testID} accessibilityRole={selected === undefined ? "menuitem" : "checkbox"} accessibilityLabel={accessibilityLabel ?? label}
    aria-disabled={disabled} aria-checked={selected} aria-expanded={next ? active : undefined} aria-haspopup={next ? "menu" : undefined} tabIndex={touch ? 0 : -1} disabled={disabled} onPress={onPress} onHoverIn={onHoverIn}
    style={state => {
      const s = state as Interaction, lit = !disabled && (active || s.pressed || !!s.hovered || !!s.focused);
      return { flexDirection: "row", alignItems: "center", minHeight: touch ? 44 : 28, gap: 8, marginHorizontal: 4, paddingHorizontal: 8, paddingVertical: 4,
        borderWidth: 1, borderColor: "transparent", borderRadius: 6, outlineWidth: 0, opacity: disabled ? 0.5 : 1,
        backgroundColor: lit ? c.surface2 : "transparent" };
    }}>
    {leading != null && leading !== false && <View style={{ width: 16, alignItems: "center", justifyContent: "center" }}>{leading}</View>}
    <View style={{ flexShrink: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={{ color: destructive ? c.statusDanger : c.foreground, fontSize: 14, lineHeight: 18 }}>{label}</Text>
      {!!detail && <Text numberOfLines={2} style={{ marginTop: 2, color: c.foregroundMuted, fontSize: 12, lineHeight: 16 }}>{detail}</Text>}
    </View>
    {end != null && end !== false && <View style={{ marginLeft: "auto", flexShrink: 0, maxWidth: "60%", alignItems: "center", justifyContent: "center" }}>{end}</View>}
  </Pressable>;
  if (!anchor && !onPointerEnter) return row;
  return <View ref={anchor} collapsable={false} onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>{row}</View>;
}

/** The rule between groups of rows. It runs the surface's full width in the border's color. */
export function MenuSeparator({ c }: { c: Colors }) {
  return <View style={{ height: 1, marginVertical: 4, backgroundColor: borderAccent(c) }}/>;
}

/** A small muted heading over a group of rows, or a line of text such as a question. */
export function MenuLabel({ c, children, tone }: { c: Colors; children: ReactNode; tone?: string }) {
  return <Text style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4, color: tone ?? c.foregroundMuted, fontSize: 12, lineHeight: 16 }}>{children}</Text>;
}

/** A text field drawn as a row's own fill, so what you type lines up with the labels above it. */
export function MenuField({ c, value, onChangeText, onSubmit, label, placeholder, autoFocus = false }: {
  c: Colors; value: string; onChangeText: (text: string) => void; onSubmit: () => void; label: string; placeholder?: string; autoFocus?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const {fontSize,touch}=useFlowTheme();
  return <View style={{ flexDirection: "row", alignItems: "center", minHeight: touch ? 32 : 28, marginHorizontal: 4, paddingHorizontal: 8, paddingVertical: 4,
    borderWidth: 1, borderColor: focused ? c.accent : borderAccent(c), borderRadius: 6, backgroundColor: c.surface2 }}>
    <TextInput autoFocus={autoFocus} accessibilityLabel={label} value={value} onChangeText={onChangeText} onSubmitEditing={onSubmit}
      placeholder={placeholder} placeholderTextColor={c.foregroundMuted}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={{ flex: 1, minWidth: 0, paddingVertical: 0, paddingHorizontal: 0, color: c.foreground, fontSize: fontSize.sm, lineHeight: Math.round(fontSize.sm*1.4), outlineWidth: 0 }}/>
  </View>;
}

/**
 * Paseo's hover intent for submenus, which only a mouse has: a row opens its submenu after a short pause, and leaving a
 * row or a submenu closes what lies past it after a grace, unless the pointer reaches a submenu first.
 */
export function useHoverIntent(openSub: (id: string) => void, closeFrom: (depth: number) => void) {
  const timers = useRef<{ open?: ReturnType<typeof setTimeout>; close?: ReturnType<typeof setTimeout> }>({});
  useEffect(() => () => { clearTimeout(timers.current.open); clearTimeout(timers.current.close); }, []);
  const mouse = (e: PointerEvent) => (e.nativeEvent as { pointerType?: string }).pointerType === "mouse";
  return {
    enter: (id: string) => (e: PointerEvent) => {
      if (!mouse(e)) return;
      clearTimeout(timers.current.close); clearTimeout(timers.current.open);
      timers.current.open = setTimeout(() => openSub(id), 90);
    },
    leave: (depth: number) => (e: PointerEvent) => {
      if (!mouse(e)) return;
      clearTimeout(timers.current.open); clearTimeout(timers.current.close);
      timers.current.close = setTimeout(() => closeFrom(depth), 260);
    },
    stay: (e: PointerEvent) => { if (mouse(e)) clearTimeout(timers.current.close); },
  };
}
