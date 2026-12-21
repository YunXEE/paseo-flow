import { useEffect, useMemo, useRef, useState } from "react";
import { defineSettings } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { defaultDisplay, displaySchema, type SidebarDisplay } from "./sidebar-display";
import { tr } from "./i18n";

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
