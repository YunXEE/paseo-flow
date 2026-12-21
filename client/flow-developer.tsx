import { Text } from "./flow-theme";
import { useRef, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useQueries } from "@tanstack/react-query";
import { useHosts, type PluginClientContext, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsRow, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { devStatusRpc, type DevTarget } from "../shared/flow-developer";
import { alignDevHosts } from "./flow-dev-update";
import { hostRpcSources } from "./host-rpc";
import { tr, useLocale } from "./i18n";

const subscribe=(notify:()=>void)=>hostRpcSources.subscribe(notify);
const connected=()=>hostRpcSources.list().sort().join("\n");

export function DeveloperSettings({host,theme,client}:PluginSurfaceProps & {client:PluginClientContext}){
  useLocale();
  const hosts=useHosts();
  useSyncExternalStore(subscribe,connected);
  const [choices,choose]=useState<Record<string,boolean>>({});
  const [target,setTarget]=useState<DevTarget>();
  const [errors,setErrors]=useState<string[]>([]);
  const [busy,setBusy]=useState(false),lock=useRef(false);
  const rows=[{id:host.id,label:host.label,rpc:client.rpc.bind(client),online:true},
    ...hosts.filter(h=>h.serverId!==host.id).map(h=>({id:h.serverId,label:h.label,
      rpc:hostRpcSources.get(h.serverId),online:h.status==="online"}))];
  const checks=useQueries({queries:rows.map(({id,rpc,online})=>({
    queryKey:["flow-dev-status",id],enabled:!!rpc && online,retry:false,
    queryFn:async()=>{
      const status=await rpc!(devStatusRpc,{});
      if(status.host!==id)throw Error("Flow host identity mismatch");
      return status;
    },
    refetchInterval:(q:{state:{data?:{updating?:string}}})=>q.state.data?.updating ? 2000 : 12000,
  }))});
  const ready=rows.flatMap((row,i)=>{
    const status=checks[i].data;
    if(!row.online || !row.rpc || !status?.revision || checks[i].isError)return [];
    return [{id:row.id,rpc:row.rpc,revision:status.revision}];
  });
  const checking=checks.some((q,i)=>rows[i].online && !!rows[i].rpc && q.isLoading);
  const selected=(id:string)=>choices[id]??(id===host.id || ready.length<=2);
  const chosen=ready.filter(row=>selected(row.id));
  const updating=checks.some(q=>q.data?.updating);
  const disabled=checking || busy || updating;
  async function align(){
    if(lock.current || disabled || !chosen.length)return;
    lock.current=true;setBusy(true);setErrors([]);setTarget(undefined);
    try{
      const result=await alignDevHosts(chosen);
      setTarget(result.target);setErrors(result.failed);
      void Promise.all(checks.map((q,i)=>rows[i].rpc && rows[i].online && q.refetch()));
    }catch{setErrors(chosen.map(row=>row.id));}
    finally{lock.current=false;setBusy(false);}
  }
  return <View style={{padding:16,gap:14}}>
    <SettingsSection title={tr("开发版本")}>
      <SettingsCard>
        <SettingsAction label={tr("同步开发版")} actionLabel={checking || busy?tr("正在检查…"):updating?tr("正在更新…"):tr("更新所选主机 · {n}",{n:chosen.length})}
          hint={tr("从 GitHub 获取版本号最高的 dev 分支，将所选主机更新到同一提交。插件会重载，运行中的任务可能短暂中断。")}
          disabled={disabled || !chosen.length} onPress={()=>void align()}/>
      </SettingsCard>
      {!!target && <Text style={{color:theme.colors.foregroundMuted,fontSize:12}}>{target.branch} · {target.revision.slice(0,8)}</Text>}
    </SettingsSection>
    <SettingsSection title={tr("参与主机")}>
      <SettingsCard>
        {rows.map(({id,label,online,rpc},i)=>{
          const q=checks[i],s=q.data;
          if(!online || !rpc || q.isError || !s?.revision)return <SettingsRow key={id} label={label}
            hint={!online?tr("未连接"):rpc && q.isLoading?tr("正在读取…"):tr("请先在这台主机上安装支持同步的 Flow Git 版")}/>;
          const state=s.updating?tr("正在更新…"):s.revision===target?.revision?tr("已对齐"):null;
          const failed=errors.includes(id) || s.failed && (!target || s.failed===target.revision);
          return <SettingsSwitch key={id} label={label} hint={[s.version,s.revision.slice(0,8),state].filter(Boolean).join(" · ")}
            error={failed?tr("更新失败，请检查主机连接和 Git 来源后重试"):undefined}
            value={selected(id)} disabled={disabled} onValueChange={value=>choose(prev=>({...prev,[id]:value}))}/>;
        })}
      </SettingsCard>
    </SettingsSection>
  </View>;
}
