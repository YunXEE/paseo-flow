import { useEffect, useRef, useState } from "react";
import { ScrollView, Text } from "react-native";
import { defineSettings } from "@getpaseo/plugin";
import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { Button, Field } from "./flow-ui";
import { migrateSidebarStyle, sidebarStyleSchema } from "./sidebar-style";
import { defaultDisplay, displaySchema, type SidebarDisplay } from "./sidebar-display";

export const displaySettings = defineSettings({ id: "sidebar-display", scope: "device", version: 1, schema: displaySchema });

// A second toggle can arrive while Paseo is saving the first settings revision.
export function useDisplayPreferences() {
  const settings = useSettings(displaySettings), toast = useToast();
  const [pending, setPending] = useState<Partial<SidebarDisplay>[]>([]);
  const writing = useRef(false);
  const ready = settings.status === "ready";
  const display: SidebarDisplay = Object.assign({}, ready ? settings.values : defaultDisplay, ...pending);
  useEffect(() => {
    if (settings.status !== "ready" || settings.saving || writing.current || !pending.length) return;
    writing.current = true;
    const count = pending.length, values = Object.assign({}, settings.values, ...pending);
    void settings.save(values, settings.revision).then(async ok => {
      if (!ok) { toast.error("侧栏显示偏好保存失败，请重试"); await settings.reload(); }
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

export function SidebarSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(sidebarSettings), c = theme.colors;
  const [draft, setDraft] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const current = settings.status === "ready" ? JSON.stringify(settings.values, null, 2) : "";
  async function apply() {
    if (settings.status !== "ready") return;
    try {
      const style = sidebarStyleSchema.parse(JSON.parse(draft ?? current));
      if (await settings.save(style, settings.revision)) {
        setDraft(null);
        setFeedback("已应用到这台设备");
      }
    } catch {
      setFeedback("请粘贴调样网页导出的样式 JSON");
    }
  }
  return <ScrollView contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 560 }}>
    <Field c={c} title="侧栏样式 JSON" value={draft ?? current} multi
      onChange={value => {setDraft(value); setFeedback("");}}/>
    <Button c={c} title="应用到本机" onPress={() => void apply()} disabled={settings.status !== "ready" || settings.saving}/>
    <Button c={c} title="恢复默认样式" onPress={async () => {
      if (await settings.reset()) { setDraft(null); setFeedback("已恢复默认样式"); }
    }} disabled={settings.saving || settings.status === "loading"}/>
    <Text accessibilityLiveRegion="polite" style={{ color: c.foregroundMuted }}>
      {settings.saveError || (settings.status === "error" || settings.status === "invalid" ? settings.error : feedback)}
    </Text>
  </ScrollView>;
}
