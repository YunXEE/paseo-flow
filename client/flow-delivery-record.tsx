import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { archiveDelivery, markDeliveryViewed, type DeliveryReview } from "../shared/flow";
import { observeVisibleDelivery } from "./flow-delivery-visibility";
import { deliveryMarkdown } from "./flow-history";
import { Button, Label, StatusBadge, useFailure, type Colors, type StatusTone } from "./flow-ui";
import { useHostRpc } from "./owner-rpc";
import { tr } from "./i18n";

interface Props {
  c:Colors; host:string; owner?:string; run:string; node:string; review:DeliveryReview;
  active:boolean; selected:boolean; onSelect:()=>void; summary:string; author?:string;
}

export function DeliveryRecord({c,host,owner,run,node,review,active,selected,onSelect,summary,author}:Props) {
  // A node another host runs keeps its review on that host.
  const mark=useHostRpc(markDeliveryViewed,owner),archive=useHostRpc(archiveDelivery,owner),cache=useQueryClient();
  const {visit}=review,marker=useRef<View>(null),operation=useRef<"view"|"archive"|null>(null);
  // A failed view or archive shows as a toast; `failed` only stops the record from marking itself viewed again until you ask.
  const [viewedHere,setViewedHere]=useState(false),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const failure=useFailure();
  const [attempt,retry]=useState(0);
  const viewed=review.viewed||viewedHere;
  const archived=review.archive==="archived",manual=review.archive==="manual";
  const canArchive=manual||review.archive==="none";
  const canObserve=Platform.OS==="web"&&typeof IntersectionObserver!=="undefined";
  const refresh=useCallback(()=>Promise.all([
    cache.invalidateQueries({queryKey:["flow-room",host,run]}),
    cache.invalidateQueries({queryKey:["flow-index",host]}),
    cache.invalidateQueries({queryKey:["flow-sidebar-badges",host]}),
  ]),[cache,host,run]);
  const acknowledge=useCallback(async()=>{
    if(!active||viewed||archived||operation.current)return;
    operation.current="view";setBusy(true);setFailed(false);
    try {
      const ok=await mark({run,node,visit});
      if(ok)setViewedHere(true);
      await refresh();
      if(!ok)throw Error(tr("交付轮次已变更，请查看最新记录。"));
    } catch(e){setFailed(true);failure(e);}
    finally{operation.current=null;setBusy(false);}
  },[active,archived,failure,mark,node,refresh,run,viewed,visit]);
  useLayoutEffect(()=>{
    if(!active||!selected||!canObserve||viewed||archived||failed||!marker.current)return;
    return observeVisibleDelivery(marker.current as unknown as HTMLElement,()=>void acknowledge());
  },[active,selected,canObserve,viewed,archived,failed,acknowledge,attempt]);
  function viewDelivery(){
    if(!canObserve){void acknowledge();return;}
    onSelect();setFailed(false);retry(v=>v+1);
    (marker.current as unknown as HTMLElement|null)?.scrollIntoView({block:"nearest"});
  }
  async function archiveVisit(){
    if(!active||!viewed||!canArchive||operation.current)return;
    operation.current="archive";setBusy(true);setFailed(false);
    try {
      const ok=await archive({run,node,visit});
      await refresh();
      if(!ok)throw Error(tr("当前交付未归档，请核对本轮记录。"));
    } catch(e){setFailed(true);failure(e);}
    finally{operation.current=null;setBusy(false);}
  }
  const status=archived?tr("已归档"):review.archive==="queued"?tr("正在归档"):manual?tr("待归档"):viewed?tr("已查看"):tr("待查看");
  const waiting=!archived&&review.archive!=="queued"&&(manual||!viewed);
  const tone:StatusTone=archived?"success":review.archive==="queued"?"running":waiting?"needs_input":"idle";
  const canView=active&&!viewed&&!archived, canFile=canArchive&&(manual||viewed);
  return <View style={{gap:8}}>
    {author&&<Label c={c} muted>{author}</Label>}
    <View ref={marker} collapsable={false} testID="coco-current-delivery">
      <Markdown>{deliveryMarkdown(summary)}</Markdown>
    </View>
    <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>
      <StatusBadge c={c} tone={tone}>{status}</StatusBadge>
      {(canView||canFile)&&<View style={{flexDirection:"row",alignItems:"center",gap:8,marginLeft:"auto"}}>
        {canView&&<Button c={c} size="sm" tone="outline" title={tr("查看本次交付")} icon="Eye" disabled={busy} onPress={viewDelivery}/>}
        {canFile&&<Button c={c} size="sm" tone="outline" title={tr("归档本次交付")} icon="Archive" disabled={!active||!viewed||busy} onPress={()=>void archiveVisit()}/>}
      </View>}
    </View>
    {!!review.error&&<Text accessibilityRole="alert" selectable style={{color:c.statusDanger}}>{review.error}</Text>}
  </View>;
}
