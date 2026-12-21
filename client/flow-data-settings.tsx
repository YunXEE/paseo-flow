import { Text } from "./flow-theme";
import { useState } from "react";
import { View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection } from "@getpaseo/plugin/client/ui";
import { clearFlowCache } from "../shared/flow";
import { Confirm, useFailure } from "./flow-ui";
import { tr, useLocale } from "./i18n";

export function FlowDataSettings({host,theme}:PluginSurfaceProps) {
  useLocale();
  const clear=useRpc(clearFlowCache), cache=useQueryClient(), c=theme.colors;
  const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false);
  const [result,setResult]=useState("");
  const failure=useFailure();

  async function clearConfirmed() {
    if(!confirm||busy)return;
    setBusy(true);
    setResult("");
    try{
      const cleared=await clear({});
      await Promise.all([
        cache.resetQueries({queryKey:["flow-index",host.id]}),
        cache.resetQueries({queryKey:["flow-room",host.id]}),
        cache.resetQueries({queryKey:["flow-sidebar-badges",host.id]}),
        cache.resetQueries({queryKey:["flow-preview"]}),
      ]);
      setResult(tr("已清除 {templates} 个模板和 {runs} 条运行记录。",{templates:cleared.templates,runs:cleared.runs}));
      if(!cleared.previewsCleared)failure(tr("部分预览文件清除失败，请重试。"));
    }catch(cause){
      failure(cause);
    }finally{
      setBusy(false);
      setConfirm(false);
    }
  }
  return <View style={{padding:16,gap:8}}>
    <SettingsSection title={tr("{label} · Flow 数据",{label:host.label})}>
      <SettingsCard>
        <SettingsAction label={tr("Flow 缓存")} hint={tr("清除当前主机上全部 Flow 模板和运行历史，包含群聊、交付记录与预览。")}
          actionLabel={tr("清除缓存")} disabled={confirm} onPress={()=>{setResult("");setConfirm(true);}}/>
      </SettingsCard>
    </SettingsSection>
    {confirm&&<Confirm c={c} title={tr("清除 Flow 缓存")} message={tr("永久清除 {label} 上的全部 Flow 模板和运行历史，包含群聊、交付记录与预览。",{label:host.label})}
      action={busy?tr("正在清除…"):tr("确认清除")} busy={busy} onConfirm={()=>void clearConfirmed()} onCancel={()=>setConfirm(false)}/>}
    {!!result&&<Text style={{color:c.foregroundMuted}}>{result}</Text>}
  </View>;
}
