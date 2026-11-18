import { useState } from "react";
import { ScrollView, Text } from "react-native";
import { defineSettings } from "@getpaseo/plugin";
import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Button, Field } from "./flow-ui";
import { migrateSidebarStyle, sidebarStyleSchema } from "./sidebar-style";

export const sidebarSettings = defineSettings({
  id: "sidebar-style", scope: "device", version: 2, schema: sidebarStyleSchema, migrate: migrateSidebarStyle,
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
