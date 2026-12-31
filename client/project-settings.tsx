import { Text } from "./flow-theme";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { profilesRpc } from "../shared/flow";
import { experimentalSettings, holdChoices, reviewMinutesValue, type FlowOptions } from "../shared/flow-settings";
import { Input } from "./flow-ui";
import { tr, trText, useLocale } from "./i18n";

/** "15 分钟", "1 小时", "1 天". */
export function holdLabel(minutes: number) {
  if (minutes % 1440 === 0) return tr("{count} 天", { count: minutes / 1440 });
  if (minutes % 60 === 0) return tr("{count} 小时", { count: minutes / 60 });
  return tr("{count} 分钟", { count: minutes });
}

type MinutesKey = "reviewMinutes" | "navigatorMinutes";

/** A run that spans several hosts follows the project settings on the host that started it. */
export function ProjectSettings({ theme, host }: PluginSurfaceProps) {
  useLocale();
  const settings = useSettings(experimentalSettings);
  const toast = useToast(), writing = useRef(false);
  const [drafts, setDrafts] = useState<Partial<Record<MinutesKey, string>>>({});
  const readProfiles = useRpc(profilesRpc);
  const profiles = useQuery({queryKey:["flow-native-profiles", host.id], queryFn:() => readProfiles({}), retry:false, staleTime:10_000});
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
  function draftMinutes(key: MinutesKey, text?: string) {
    setDrafts(({[key]:_, ...rest}) => text === undefined ? rest : {...rest, [key]:text});
  }
  /** What a minutes field holds now, unless it isn't valid. */
  function minutesOf(key: MinutesKey): Partial<FlowOptions> {
    const value = reviewMinutesValue(drafts[key] ?? String(values[key]));
    return value === undefined ? {} : {[key]:value};
  }
  function commitMinutes(key: MinutesKey) {
    const value = minutesOf(key)[key];
    if (value === undefined || drafts[key] === undefined) return;
    if (value !== values[key]) save({[key]:value});
    draftMinutes(key);
  }
  function minutesRow(key: MinutesKey, enabled: boolean, label: string, name: string, testID: string) {
    return <SettingsRow label={label} error={minutesOf(key)[key] === undefined ? tr("请输入正整数分钟。") : null}>
      <View style={{flexDirection:"row",alignItems:"center",gap:8,opacity:enabled?1:0.5}}>
        <Input c={c} testID={testID} accessibilityLabel={name} value={drafts[key] ?? String(values[key])}
          editable={enabled} keyboardType="number-pad" inputMode="numeric" returnKeyType="done"
          selectTextOnFocus onChangeText={text=>draftMinutes(key,text)} onBlur={()=>commitMinutes(key)} blurOnSubmit
          onKeyPress={e=>{if(e.nativeEvent.key==="Escape")draftMinutes(key);}}
          style={{width:92}} inputStyle={{textAlign:"center"}}/>
        <Text style={{color:c.foregroundMuted,fontSize:14}}>{tr("分钟")}</Text>
      </View>
    </SettingsRow>;
  }
  const chosen = values.navigatorProfile, listed = profiles.data ?? [];
  const checkers = [{value:"", label:tr("不检查方向")}, ...listed.map(profile => ({value:profile.id, label:profile.name})),
    ...(chosen && !listed.some(profile => profile.id === chosen) ? [{value:chosen, label:profiles.data ? tr("已移除的预设") : chosen}] : [])];
  const hold = String(values.holdMinutes);
  const choices = (holdChoices as readonly number[]).includes(values.holdMinutes) ? holdChoices : [...holdChoices, values.holdMinutes].sort((a, b) => a - b);
  return <View style={{ padding: 16, gap: 16 }}>
    <SettingsSection title={tr("节点复核")}>
      <SettingsCard>
        <SettingsSwitch label={tr("启用节点复核")} value={values.reviewEnabled}
          hint={tr("你没有介入、Agent 独自工作满设定时间后，Flow 自动请它复述目标和进度，并在群聊留下复核卡片。节点之间发消息不会重新计时。")}
          onValueChange={reviewEnabled => {draftMinutes("reviewMinutes");save({reviewEnabled,...minutesOf("reviewMinutes")});}}/>
        {minutesRow("reviewMinutes", values.reviewEnabled, tr("复核时间"), tr("复核时间（分钟）"), "flow-review-minutes")}
      </SettingsCard>
    </SettingsSection>
    <SettingsSection title={tr("领航员")}>
      <SettingsCard>
        <SettingsSwitch label={tr("启用领航员")} value={values.navigator}
          hint={tr("Flow 运行时按心跳间隔写领航日志。会话因额度用完或出错停下时自动叫醒，额度用完的等到恢复再叫。都在等你处理或长时间没有变化时休眠，有变化再继续。")}
          onValueChange={navigator => {draftMinutes("navigatorMinutes");save({navigator,...minutesOf("navigatorMinutes")});}}/>
        {minutesRow("navigatorMinutes", values.navigator, tr("心跳间隔"), tr("心跳间隔（分钟）"), "flow-navigator-minutes")}
        <SettingsSelect label={tr("检查方向的预设")} value={chosen} options={checkers} disabled={!values.navigator}
          hint={tr("选择后，由该预设的一个单独会话汇报进度，并检查节点是否偏离任务，每个心跳间隔最多一次。进行中节点的会话最近的输出会发给该预设的 Provider。")}
          onValueChange={navigatorProfile => save({ navigatorProfile })}/>
        <SettingsSwitch label={tr("北极燕鸥图标")} value={values.navigatorIcon} disabled={!values.navigator}
          hint={tr("打开后，侧栏里的领航员用北极燕鸥图标。关掉时用所属项目的图标。")}
          onValueChange={navigatorIcon => save({ navigatorIcon })}/>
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
    {!!settings.saveError && <Text style={{ color: c.statusDanger, fontSize: 12 }}>{trText(settings.saveError)}</Text>}
  </View>;
}
