import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ScrollView, Text, View } from "react-native";
import { defineSettings } from "@getpaseo/plugin";
import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsInput, useToast, type SettingsInputHandle } from "@getpaseo/plugin/client/ui";
import { Button, Field, Row } from "./flow-ui";
import { defaultSidebarStyle, migrateSidebarStyle, sidebarStyleControls, sidebarStyleSchema, type SidebarStyle } from "./sidebar-style";
import { SidebarStyleEdits } from "./sidebar-style-edits";
import { defaultDisplay, displaySchema, type SidebarDisplay } from "./sidebar-display";
import { tr, useLocale } from "./i18n";

export const displaySettings = defineSettings({ id: "sidebar-display", scope: "device", version: 1, schema: displaySchema });

// A second toggle can arrive while Paseo is saving the first settings revision.
export function useDisplayPreferences() {
  const settings = useSettings(displaySettings), toast = useToast();
  const [pending, setPending] = useState<Partial<SidebarDisplay>[]>([]);
  const writing = useRef(false);
  const ready = settings.status === "ready";
  const base = ready ? settings.values : defaultDisplay;
  const display = useMemo<SidebarDisplay>(() => pending.length ? Object.assign({}, base, ...pending) : base, [base, pending]);
  useEffect(() => {
    if (settings.status !== "ready" || settings.saving || writing.current || !pending.length) return;
    writing.current = true;
    const count = pending.length, values = Object.assign({}, settings.values, ...pending);
    void settings.save(values, settings.revision).then(async ok => {
      if (!ok) { toast.error(tr("侧栏显示偏好保存失败，请重试")); await settings.reload(); }
    }).finally(() => {
      writing.current = false;
      setPending(remaining => remaining.slice(count));
    });
  }, [settings, pending, toast]);
  return { display, busy: !ready, error: settings.saveError || (settings.status === "error" || settings.status === "invalid" ? settings.error : null),
    onDisplay: (patch: Partial<SidebarDisplay>) => { if (ready) setPending(prev => [...prev, patch]); } };
}

export const sidebarSettings = defineSettings({
  id: "sidebar-style", scope: "device", version: 3, schema: sidebarStyleSchema, migrate: migrateSidebarStyle,
});

const styleEdits = new SidebarStyleEdits();

export function useSidebarStyle() {
  const settings = useSettings(sidebarSettings);
  const edits = useSyncExternalStore(styleEdits.subscribe, styleEdits.getSnapshot);
  const ready = settings.status === "ready";
  useEffect(() => { if (ready) void styleEdits.flush(settings); }, [settings, ready, edits]);
  function change(patch: Partial<SidebarStyle>) {
    if (!ready) return;
    styleEdits.change(patch);
    void styleEdits.flush(settings);
  }
  const base = ready ? settings.values : defaultSidebarStyle;
  const style = useMemo(() => ({ ...base, ...edits.patch }), [base, edits.patch]);
  return { settings, edits, change, style };
}

export function SidebarSettings({ theme, layout }: PluginSurfaceProps) {
  useLocale();
  const { settings, edits, change, style } = useSidebarStyle();
  const c = theme.colors;
  const [json, setJson] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState("");
  const hexInput = useRef<SettingsInputHandle>(null), [hexError, setHexError] = useState(false);
  const accent = style.accent ?? c.accent;
  // The phone's hex field keeps what you type until it is a color, and shows the accent again when it changes elsewhere.
  useEffect(() => {
    const input = hexInput.current;
    if (input && input.getText().toLowerCase() !== accent.toLowerCase()) { input.replaceText(accent); setHexError(false); }
  }, [accent]);
  function importStyle() {
    try {
      change(sidebarStyleSchema.parse(JSON.parse(json ?? "")));
      setJson(null);
      setJsonError("");
    } catch { setJsonError(tr("请输入有效的侧栏样式 JSON")); }
  }
  if (settings.status !== "ready") return <View style={{ padding: 16, flexDirection: "row", alignItems: "center", gap: 8 }}>
    <Text style={{ flex: 1, minWidth: 0, color: c.foregroundMuted }}>{settings.status === "loading" ? tr("正在读取本机侧栏样式…") : settings.error}</Text>
    {settings.status === "error" && <Button c={c} size="sm" tone="outline" icon="RotateCw" title={tr("重新读取")} onPress={() => void settings.reload()}/>}
    {settings.status === "invalid" && <Button c={c} size="sm" tone="outline" title={tr("恢复默认样式")} onPress={() => void settings.reset()}/>}
  </View>;
  return <ScrollView contentContainerStyle={{ padding: 16, gap: 16, width: "100%", maxWidth: 560 }}>
    <Text style={{ color: c.foregroundMuted }}>{tr("调整会实时显示在工作台侧栏，并保存到这台设备。")}</Text>
    {sidebarStyleControls.map(({ key, name: zh, min, max }) => { const name = tr(zh); return <View key={key} style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Text style={{ flex: 1, color: c.foreground }}>{name}</Text>
        {layout.platform !== "web" && <Button c={c} size="sm" tone="ghost" iconOnly icon="Minus" title={tr("减小{name}",{name})} disabled={style[key] <= min} onPress={() => change({ [key]: style[key] - 1 })}/>}
        <Text style={{ minWidth: 44, textAlign: "center", color: c.foregroundMuted }}>{style[key]} px</Text>
        {layout.platform !== "web" && <Button c={c} size="sm" tone="ghost" iconOnly icon="Plus" title={tr("增大{name}",{name})} disabled={style[key] >= max} onPress={() => change({ [key]: style[key] + 1 })}/>}
      </View>
      {layout.platform === "web" && <input type="range" aria-label={name} value={style[key]} min={min} max={max} step={1}
        style={{ width: "100%", margin: 0, accentColor: accent }} onChange={event => change({ [key]: event.currentTarget.valueAsNumber })}/>}
    </View>;})}
    {layout.platform === "web" ? <View style={{ gap: 6 }}>
      <Text style={{ color: c.foreground }}>{tr("强调色")}</Text>
      <Row>
        <input type="color" aria-label={tr("强调色")} value={accent} onChange={event => change({ accent: event.currentTarget.value })}
          style={{ cursor: "pointer", width: 48, height: 32, border: 0, backgroundColor: "transparent" }}/>
        <Button c={c} size="sm" tone="outline" title={tr("跟随主题")} active={style.accent === null} onPress={() => change({ accent: null })}/>
      </Row>
    </View> : <View style={{ gap: 8 }}>
      <SettingsCard>
        <SettingsInput ref={hexInput} label={tr("强调色")} initialValue={accent} placeholder="#20744A" error={hexError ? tr("请输入六位色值，例如 #20744A") : null}
          onChangeText={value => { const ok = /^#[0-9a-f]{6}$/i.test(value); setHexError(!ok && value.length > 0); if (ok) change({ accent: value }); }}/>
      </SettingsCard>
      <Row><Button c={c} size="sm" tone="outline" title={tr("跟随主题")} active={style.accent === null} onPress={() => change({ accent: null })}/></Row>
    </View>}
    <Row>
      <Button c={c} size="sm" tone="outline" icon="RotateCcw" title={tr("恢复默认样式")} onPress={() => change(defaultSidebarStyle)}/>
      <Button c={c} size="sm" tone="ghost" icon="Braces" title={tr("导入样式 JSON")} active={json !== null} onPress={() => {
        setJson(json === null ? JSON.stringify(style, null, 2) : null);
        setJsonError("");
      }}/>
    </Row>
    {json !== null && <>
      <Field c={c} title={tr("侧栏样式 JSON")} value={json} multi onChange={value => { setJson(value); setJsonError(""); }}
        trailing={<Button c={c} size="sm" tone="outline" title={tr("应用到本机")} onPress={importStyle}/>}/>
      {!!jsonError && <Text accessibilityRole="alert" style={{ color: c.statusDanger }}>{jsonError}</Text>}
    </>}
    {edits.failed && <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text accessibilityRole="alert" style={{ flex: 1, minWidth: 0, color: c.statusDanger }}>{settings.saveError || tr("本机侧栏样式保存失败")}</Text>
      <Button c={c} size="sm" tone="outline" icon="RotateCw" title={tr("重试保存")} onPress={() => change({})}/>
    </View>}
  </ScrollView>;
}
