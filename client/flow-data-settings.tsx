import { useState } from "react";
import { Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection } from "@getpaseo/plugin/client/ui";
import { clearFlowCache } from "../shared/flow";
import { Button, Row } from "./flow-ui";

export function FlowDataSettings({host,theme}:PluginSurfaceProps) {
  const clear=useRpc(clearFlowCache), cache=useQueryClient(), c=theme.colors;
  const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false);
  const [error,setError]=useState(""),[result,setResult]=useState("");

  async function clearConfirmed() {
    if(!confirm||busy)return;
    setBusy(true);
    setError("");
    setResult("");
    try{
      const cleared=await clear({});
      await Promise.all([
        cache.resetQueries({queryKey:["flow-index",host.id]}),
        cache.resetQueries({queryKey:["flow-room",host.id]}),
        cache.resetQueries({queryKey:["flow-sidebar-badges",host.id]}),
        cache.resetQueries({queryKey:["flow-preview"]}),
      ]);
      setResult("已清除 "+cleared.templates+" 个模板和 "+cleared.runs+" 条运行记录。");
      if(!cleared.previewsCleared)setError("部分预览文件清除失败，请重试。");
    }catch(cause){
      setError(cause instanceof Error?cause.message:String(cause));
    }finally{
      setBusy(false);
      setConfirm(false);
    }
  }
  return <View style={{padding:16,gap:10}}>
    <SettingsSection title={host.label+" · Flow 数据"}>
      <SettingsCard>
        <SettingsAction label="Flow 缓存" hint="清除当前主机上全部 Flow 模板和运行历史，包含群聊、交付记录与预览。"
          actionLabel="清除缓存" disabled={confirm} onPress={()=>{setError("");setResult("");setConfirm(true);}}/>
      </SettingsCard>
    </SettingsSection>
    {confirm&&<View style={{gap:8,padding:10,borderWidth:1,borderColor:c.border,borderRadius:6}}>
      <Text style={{color:c.statusDanger}}>永久清除 {host.label} 上的全部 Flow 模板和历史？</Text>
      <Row><Button c={c} title={busy?"正在清除…":"确认清除"} disabled={busy} onPress={()=>void clearConfirmed()}/>
        <Button c={c} title="取消" disabled={busy} onPress={()=>setConfirm(false)}/></Row>
    </View>}
    {!!result&&<Text style={{color:c.foregroundMuted}}>{result}</Text>}
    {!!error&&<Text accessibilityRole="alert" selectable style={{color:c.statusDanger}}>{error}</Text>}
  </View>;
}
