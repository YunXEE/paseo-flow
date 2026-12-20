import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { experimentalSettings, holdChoices, reviewMinutesValue, type FlowOptions } from "../shared/flow-settings";
import { Input } from "./flow-ui";
import { tr, trText, useLocale } from "./i18n";

/** "15 分钟", "1 小时", "1 天". */
export function holdLabel(minutes: number) {
  if (minutes % 1440 === 0) return tr("{count} 天", { count: minutes / 1440 });
  if (minutes % 60 === 0) return tr("{count} 小时", { count: minutes / 60 });
  return tr("{count} 分钟", { count: minutes });
}

/** A run that spans several hosts follows the project settings on the host that started it. */
export function ProjectSettings({ theme }: PluginSurfaceProps) {
  useLocale();
  const settings = useSettings(experimentalSettings);
  const toast = useToast(), writing = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  const c = theme.colors;

  // Blurring the minutes field and pressing a switch can be one gesture. Preserve
  // both edits and serialize whole-document saves against the host's latest revision.
  const [pending,queue] = useState<Partial<FlowOptions>>({});
  const lastSaved = useRef<string | null>(null);
  function save(patch:Partial<FlowOptions>) {queue(old=>({...old,...patch}));}
  useEffect(()=>{
    if (settings.status!=="ready" || settings.saving || writing.current ||
      lastSaved.current===settings.revision || !Object.keys(pending).length) return;
    const revision=settings.revision;
    if ((Object.keys(pending) as (keyof FlowOptions)[]).every(key=>settings.values[key]===pending[key])) {
      queue({});
      return;
    }
    writing.current=true;
    void settings.save({...settings.values,...pending},revision).then(async saved=>{
      writing.current=false;
      if (!saved) {
        queue({});
        toast.error(tr("设置保存失败。已重新读取，请重试。"));
        await settings.reload();
        return;
      }
      lastSaved.current=revision;
      queue(latest=>{
        const rest={...latest};
        for (const k of Object.keys(pending) as (keyof FlowOptions)[])
          if (rest[k]===pending[k]) delete rest[k];
        return rest;
      });
    });
  },[pending,settings,toast]);

  if (settings.status !== "ready") {
    const error = settings.status === "error" || settings.status === "invalid" ? trText(settings.error) : "";
    return <View style={{ padding: 16, gap: 12 }}>
      <Text style={{ color: error ? c.statusDanger : c.foregroundMuted }}>{error || tr("正在读取项目设置…")}</Text>
      {!!error && <SettingsAction label={tr("项目设置")} actionLabel={tr("重新读取")} onPress={() => { void settings.reload(); }}/>}
    </View>;
  }
  const values = {...settings.values,...pending};
  const minutes = draft ?? String(values.reviewMinutes);
  const value = reviewMinutesValue(minutes);
  function commitTime() {
    if (value === undefined || draft === null) return;
    if (value !== values.reviewMinutes) save({reviewMinutes:value});
    setDraft(null);
  }
  const hold = String(values.holdMinutes);
  const choices = (holdChoices as readonly number[]).includes(values.holdMinutes) ? holdChoices : [...holdChoices, values.holdMinutes].sort((a, b) => a - b);
  return <View style={{ padding: 16, gap: 16 }}>
    <SettingsSection title={tr("节点复核")}>
      <SettingsCard>
        <SettingsSwitch label={tr("启用节点复核")} value={values.reviewEnabled}
          hint={tr("达到设定时间后，只向 Agent 重发当前节点的任务描述。")}
          onValueChange={reviewEnabled => {setDraft(null);save({reviewEnabled,...(value!==undefined&&{reviewMinutes:value})});}}/>
        <SettingsRow label={tr("复核时间")} error={value===undefined ? tr("请输入正整数分钟。") : null}>
          <View style={{flexDirection:"row",alignItems:"center",gap:8,opacity:values.reviewEnabled?1:0.5}}>
            <Input c={c} testID="flow-review-minutes" accessibilityLabel={tr("复核时间（分钟）")} value={minutes}
              editable={values.reviewEnabled} keyboardType="number-pad" inputMode="numeric" returnKeyType="done"
              selectTextOnFocus onChangeText={setDraft} onBlur={commitTime} blurOnSubmit
              onKeyPress={e=>{if(e.nativeEvent.key==="Escape")setDraft(null);}}
              style={{width:92}} inputStyle={{textAlign:"center",fontSize:theme.fontSize?.base??14}}/>
            <Text style={{color:c.foregroundMuted,fontSize:theme.fontSize?.base??14}}>{tr("分钟")}</Text>
          </View>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
    <SettingsSection title={tr("实验性")}>
      <SettingsCard>
        <SettingsSwitch label={tr("声明占用")} value={values.claims} onValueChange={claims => save({ claims })}
          hint={tr("节点开工时由 Agent 声明要改的位置，先锁先得，交付时释放；关掉时「节点更改」只列交付的 Commit")}/>
        <SettingsSelect label={tr("有人排队时最长持有")} value={hold}
          hint={tr("从有节点开始排队算起，占用最多再保留这么久，到期自动释放；没人排队不限时")}
          options={choices.map(minutes => ({ value: String(minutes), label: holdLabel(minutes) }))}
          onValueChange={value => save({ holdMinutes: Number(value) })}/>
        <SettingsSwitch label={tr("Git LFS 支持")} value={values.lfs} onValueChange={lfs => save({ lfs })}
          hint={tr("输入框上方多一个 LFS 胶囊，LFS 文件和其他 Git 改动分开统计；节点占用的 LFS 文件由 Flow 加锁")}/>
      </SettingsCard>
    </SettingsSection>
    {!!settings.saveError && <Text style={{ color: c.statusDanger, fontSize: theme.fontSize?.sm??12 }}>{trText(settings.saveError)}</Text>}
  </View>;
}
