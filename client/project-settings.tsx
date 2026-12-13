import { useRef } from "react";
import { Text, View } from "react-native";
import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { experimentalSettings, holdChoices, type FlowOptions } from "../shared/flow-settings";
import { tr, trText, useLocale } from "./i18n";

/** "15 分钟", "1 小时", "1 天". */
export function holdLabel(minutes: number) {
  if (minutes % 1440 === 0) return tr("{count} 天", { count: minutes / 1440 });
  if (minutes % 60 === 0) return tr("{count} 小时", { count: minutes / 60 });
  return tr("{count} 分钟", { count: minutes });
}

/**
 * 项目设置 keeps only the experimental switches, saved on the host the screen is for. A run that spans several hosts
 * follows the host that started it.
 */
export function ProjectSettings({ theme }: PluginSurfaceProps) {
  useLocale();
  const settings = useSettings(experimentalSettings);
  const toast = useToast(), writing = useRef(false);
  const c = theme.colors;

  async function save(change: Partial<FlowOptions>) {
    if (settings.status !== "ready" || settings.saving || writing.current) return;
    writing.current = true;
    try {
      if (!await settings.save({ ...settings.values, ...change }, settings.revision)) {
        toast.error(tr("设置保存失败。已重新读取，请重试。"));
        await settings.reload();
      }
    } finally { writing.current = false; }
  }

  if (settings.status !== "ready") {
    const error = settings.status === "error" || settings.status === "invalid" ? trText(settings.error) : "";
    return <View style={{ padding: 16, gap: 10 }}>
      <Text style={{ color: error ? c.statusDanger : c.foregroundMuted }}>{error || tr("正在读取项目设置…")}</Text>
      {!!error && <SettingsAction label={tr("项目设置")} actionLabel={tr("重新读取")} onPress={() => { void settings.reload(); }}/>}
    </View>;
  }
  const values = settings.values, disabled = settings.saving;
  const hold = String(values.holdMinutes);
  const choices = (holdChoices as readonly number[]).includes(values.holdMinutes) ? holdChoices : [...holdChoices, values.holdMinutes].sort((a, b) => a - b);
  return <View style={{ padding: 16, gap: 14 }}>
    <SettingsSection title={tr("实验性")}>
      <SettingsCard>
        <SettingsSwitch label={tr("声明占用")} value={values.claims} disabled={disabled} onValueChange={claims => void save({ claims })}
          hint={tr("节点开工时由 Agent 声明要改的位置，先锁先得，交付时释放；关掉时「节点更改」只列交付的 Commit")}/>
        <SettingsSelect label={tr("有人排队时最长持有")} value={hold} disabled={disabled}
          hint={tr("从有节点开始排队算起，占用最多再保留这么久，到期自动释放；没人排队不限时")}
          options={choices.map(minutes => ({ value: String(minutes), label: holdLabel(minutes) }))}
          onValueChange={value => void save({ holdMinutes: Number(value) })}/>
        <SettingsSwitch label={tr("Git LFS 支持")} value={values.lfs} disabled={disabled} onValueChange={lfs => void save({ lfs })}
          hint={tr("输入框上方多一个 LFS 胶囊，LFS 文件和其他 Git 改动分开统计；节点占用的 LFS 文件由 Flow 加锁")}/>
      </SettingsCard>
    </SettingsSection>
    {!!settings.saveError && <Text style={{ color: c.statusDanger, fontSize: 12 }}>{trText(settings.saveError)}</Text>}
  </View>;
}
