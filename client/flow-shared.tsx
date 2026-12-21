import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useRef, useState } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import { skipToken, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatBytes } from "../shared/changes";
import { browseDeliveries, deliveryPreview, inlinePreview, shareDelivery, sharedDeliveries, type Material, type MaterialFile, type MaterialMatch } from "../shared/flow-exchange";
import { hostRpcSources } from "./host-rpc";
import { Button, Card, Confirm, Dialog, Group, Heading, Input, Label, ListCard, ListRow, Row, SectionHeader, deliveryTextStyle, shortTime, type Colors } from "./flow-ui";
import type { useFlowLibraryHosts } from "./flow-library-hosts";
import { PreviewContent } from "./flow-preview";
import { tr, trText } from "./i18n";

type Source=ReturnType<typeof useFlowLibraryHosts>[number];
export type DeliveryTarget={viewer:string;host:string;run:string;name:string;sharing?:boolean};
type DialogProps={c:Colors;target:DeliveryTarget;sources:Source[];close:()=>void};
const exchangeKey=(id:string)=>["flow-shares",id] as const;
const hostName=(sources:Source[],id:string)=>sources.find(s=>s.id===id)?.label??id;
const message=(cause:unknown)=>trText(cause instanceof Error?cause.message:String(cause));
const exchangeInstalled=(source:Source)=>source.owner && hostRpcSources.getCommands(source.id)?.exchange;

export function ReceivedPackages({c,sources,visible,open}:{c:Colors;sources:Source[];visible:boolean;open:(target:DeliveryTarget)=>void}) {
  const catalogs=useQueries({queries:sources.map(source=>({
    queryKey:exchangeKey(source.id),queryFn:source.owner?()=>source.owner!.rpc(sharedDeliveries,{}):skipToken,
    enabled:!!exchangeInstalled(source)&&visible,refetchInterval:visible?10000:false as const,retry:false,
  }))});
  const packages=catalogs.flatMap((q,i)=>!exchangeInstalled(sources[i])?[]:(q.data?.incoming??[]).map(item=>({item,source:sources[i]})));
  if (!packages.length) return null;
  return <View style={{gap:8}}>
    <SectionHeader c={c} title={tr("收到的交付物")} detail={String(packages.length)}/>
    <ListCard c={c}>{packages.map(({item,source})=>
      <ListRow c={c} key={JSON.stringify([item.host,item.run,source.id])} title={item.name}
        leading={<Icon name="Package" size={16} color={c.foregroundMuted}/>}
        detail={[hostName(sources,item.host)+" → "+source.label,shortTime(item.started),item.connected?tr("只读"):tr("来源离线")].join(" · ")}
        onPress={()=>open({viewer:source.id,host:item.host,run:item.run,name:item.name})}
        trailing={<Icon name="ChevronRight" color={c.foregroundMuted} size={14}/>}/>)}</ListCard>
  </View>;
}

export function ShareDialog({c,target,sources,close}:DialogProps) {
  const owner=sources.find(s=>s.id===target.host)?.owner;
  const cache=useQueryClient(),lock=useRef(false);
  const [busy,setBusy]=useState(false),[revoking,revoke]=useState(""),[error,setError]=useState("");
  const q=useQuery({queryKey:exchangeKey(target.host),queryFn:owner?()=>owner.rpc(sharedDeliveries,{}):skipToken,
    enabled:!!owner,retry:false,refetchInterval:8000});
  const destinations=new Set(q.data?.outgoing.filter(row=>row.run===target.run).map(row=>row.to));
  const choices=new Set([...sources.map(s=>s.id),...destinations]);
  choices.delete(target.host);
  async function change(to:string,enabled:boolean) {
    if (!owner || lock.current) return;
    lock.current=true;setBusy(true);setError("");
    try {
      await owner.rpc(shareDelivery,{run:target.run,to,enabled});
      revoke("");
      await cache.invalidateQueries({queryKey:["flow-shares"]});
      await cache.invalidateQueries({queryKey:["flow-package",to,target.host,target.run]});
    } catch(cause){setError(message(cause));}
    finally {setBusy(false);lock.current=false;}
  }
  if (revoking) return <Confirm c={c} title={tr("撤销共享？")} action={tr("撤销共享")} busy={busy} error={error}
    message={tr("停止向 {host} 共享「{name}」。离线主机将在重连后收到撤销。已经取走的副本无法收回。",{host:hostName(sources,revoking),name:target.name})}
    onConfirm={()=>void change(revoking,false)} onCancel={()=>{revoke("");setError("");}}/>;
  return <Dialog c={c} title={tr("共享交付物")} busy={busy} onClose={close} error={error || (q.error?message(q.error):"")}
    actions={[{title:tr("完成"),tone:"outline",onPress:close}]} message={<View style={{gap:12}}>
      <Heading c={c}>{target.name}</Heading>
      <Label c={c} muted>{hostName(sources,target.host)} · {tr("本次运行")}</Label>
      <Text style={{fontSize:14,color:c.foreground}}>{tr("仅共享这次运行已交付的资料。对方可按需查询和获取原件，不能访问工作区或修改运行。")}</Text>
      {!owner?<Label c={c} muted>{tr("来源离线")}</Label>:q.isLoading?<Label c={c} muted>{tr("正在读取共享状态…")}</Label>:
        !choices.size?<Label c={c} muted>{tr("请在 Paseo 连接另一台装有 Flow 的主机。")}</Label>:
          <ScrollView style={{maxHeight:280}} contentContainerStyle={{gap:8}}>{[...choices].map(id=>{
            const peer=sources.find(s=>s.id===id),online=peer&&exchangeInstalled(peer),granted=destinations.has(id);
            return <Card key={id} c={c} style={{padding:12,gap:8}}>
              <Group><Icon name="Server" size={16} color={c.foregroundMuted}/>
                <View style={{flex:1}}><Label c={c}>{hostName(sources,id)}</Label></View>
                <Text style={{fontSize:12,color:online?c.statusSuccess:c.foregroundMuted}}>{online?tr("在线"):tr("未连接")}</Text>
              </Group>
              <Label c={c} muted>{granted?tr("已共享 · 只读"):tr("尚未共享")}</Label>
              <Button c={c} tone="outline" title={granted?tr("撤销共享"):tr("只读共享给此主机")}
                disabled={busy||!q.data||!granted&&!online} onPress={()=>{setError("");if(granted)revoke(id);else void change(id,true);}}/>
            </Card>;
          })}</ScrollView>}
      <Label c={c} muted>{tr("首次读取原件时，请同时连接两台主机。")}</Label>
    </View>}/>;
}

function version(record:Material) {
  return [record.round?tr("工作区第 {n} 轮",{n:record.round}):tr("第 {visit} 次交付",{visit:record.visit}),
    tr("交付要求 v{version}",{version:record.requirementsVersion})].join(" · ");
}

function RecordCard({c,record,source,matches}:{c:Colors;record:Material;source:Source;matches?:MaterialMatch[]}) {
  return <Card c={c} style={[deliveryTextStyle,{padding:12,gap:8}]}>
    <Heading c={c}>{record.name}</Heading>
    <Label c={c} muted>{version(record)} · {shortTime(record.at)}{record.acceptedAt?" · "+tr("已验收"):""}</Label>
    <Text selectable style={{color:c.foreground,fontSize:14}}>{record.summary}</Text>
    {record.items.map(({itemId,name,receipt:r,file,unavailable})=><View key={itemId} style={{gap:4}}>
      <Label c={c}>{name}</Label>
      {r.evidence?.map((text,index)=><Text selectable key={index} style={{color:c.foreground,fontSize:14}}>{tr("已举证")} · {text}</Text>)}
      {!!r.ci&&<Label c={c} muted>CI · {r.ci.sha.slice(0,12)} · #{r.ci.attempt} · {r.ci.jobs.join(" / ")}</Label>}
      {file?<SharedAttachment c={c} source={source} file={file} visit={record.visit}/>:
        <Text selectable style={{fontSize:14,color:c.foreground}}>{r.value}</Text>}
      {!!unavailable&&<Label c={c} muted>{trText(unavailable)}</Label>}
    </View>)}
    {record.commits.map(hash=><Text key={hash} selectable style={{fontSize:12,color:c.foregroundMuted}}>Git · {hash}</Text>)}
    {record.attachments.map(file=><SharedAttachment key={file.fileRef} c={c} source={source} file={file} visit={record.visit}/>)}
    {matches?.map((m,i)=><Text selectable key={i} style={{color:c.foreground,fontSize:12}}>
      {m.field==="file"?tr("第 {line} 行",{line:m.line}):tr("匹配内容")} · {m.snippet}</Text>)}
  </Card>;
}

function SharedAttachment({c,source,file,visit}:{c:Colors;source:Source;file:MaterialFile;visit:number}) {
  const [open,toggle]=useState(false),mime=inlinePreview(file);
  const read=async(offset:number)=>{
    if (!source.owner) throw Error(tr("主机未连接"));
    const part=await source.owner.rpc(deliveryPreview,{fileRef:file.fileRef,offset});
    if (part.next<=offset||part.total!==file.bytes) throw Error(tr("预览内容不完整"));
    return part;
  };
  return <>
    <Row>{mime?<Button c={c} tone="outline" size="sm" icon="Eye" title={tr("预览 {name}",{name:file.name})}
      active={open} onPress={()=>toggle(!open)}/>:<Text selectable style={{fontSize:14,color:c.foreground}}>{file.name}</Text>}
      <Label c={c} muted>{formatBytes(file.bytes)}</Label></Row>
    {open&&mime&&<PreviewContent c={c} a={{path:file.name,name:file.name,visit,bytes:file.bytes,sha:file.sha256,mime}}
      read={read} queryKey={["flow-shared-preview",source.id,file.fileRef]}/>}
  </>;
}

export function DeliveryBrowser({c,target,sources,close}:DialogProps) {
  const {height}=useWindowDimensions();
  const source=sources.find(s=>s.id===target.viewer);
  const [draft,change]=useState(""),[keyword,search]=useState("");
  const q=useQuery({queryKey:["flow-package",target.viewer,target.host,target.run,keyword],retry:false,gcTime:0,
    queryFn:source?.owner?()=>source.owner!.rpc(browseDeliveries,{host:target.host,run:target.run,keyword:keyword||undefined}):skipToken,
    enabled:!!source?.owner,refetchInterval:15000});
  const canRead=!!source?.owner&&!q.error;
  const label=hostName(sources,target.host);
  const rows=(q.data?.records??[]).map(record=>({record,matches:keyword?q.data?.matches.filter(m=>m.node===record.node&&m.visit===record.visit):undefined}))
    .filter(row=>!keyword||row.matches?.length);
  const submit=()=>{if(draft.trim()===keyword) void q.refetch();else search(draft.trim());};
  return <Dialog c={c} title={tr("交付记录")} onClose={close}
    actions={[{title:tr("关闭"),tone:"outline",onPress:close}]}
    message={<View style={{gap:12}}>
        <Heading c={c}>{target.name}</Heading>
        <Label c={c} muted>{label} · {q.data?.cached?tr("来源离线 · 上次同步的版本"):tr("只读")}</Label>
        <Group><Input c={c} accessibilityLabel={tr("搜索交付物")} placeholder={tr("搜索交付物")} value={draft}
          onChangeText={text=>{change(text);if (!text.trim())search("");}} maxLength={500} style={{flex:1}}
          returnKeyType="search" onSubmitEditing={submit}/>
          <Button c={c} title={tr("搜索")} iconOnly icon="Search" tone="outline" onPress={submit} disabled={!canRead||q.isFetching}/></Group>
      {!source?.owner?<Label c={c} muted>{tr("主机未连接")}</Label>:q.error?<><Label c={c}>{message(q.error)}</Label>
        <Button c={c} title={tr("重试")} tone="outline" onPress={()=>void q.refetch()}/></>:q.isLoading?<Label c={c} muted>{tr("正在读取交付物…")}</Label>:
        <ScrollView key={keyword} style={{maxHeight:Math.max(160,height*0.56)}} contentContainerStyle={{gap:12}}>
            {q.data?.truncated&&<Label c={c} muted>{tr("匹配过多，请缩小搜索范围。")}</Label>}
            {!!q.data?.unavailable.length&&<Label c={c} muted>{tr("部分原件不可用，搜索结果可能不完整。")}</Label>}
            {!rows.length&&<Label c={c} muted>{keyword?tr("没有匹配的交付物"):tr("暂无已交付的资料")}</Label>}
            {rows.map(({record,matches})=><RecordCard c={c} key={record.node+"-"+record.visit} record={record} source={source} matches={matches}/>)}
        </ScrollView>}
    </View>}/>;
}
