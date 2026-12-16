import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { markDeliveryViewed, type DeliveryReview } from "../shared/flow";
import { canWatchVisibility, observeVisibleDelivery, scrollIntoView } from "./web";
import { DeliveryCard } from "./flow-delivery-card";
import { useFailure, type Colors } from "./flow-ui";
import { useHostRpc } from "./owner-rpc";
import { tr } from "./i18n";

interface Props {
  c:Colors; host:string; owner?:string; run:string; node:string; review:DeliveryReview;
  active:boolean; selected:boolean; onSelect:()=>void; summary:string; title:string; timestamp?:Date;
}

export function DeliveryRecord({c,host,owner,run,node,review,active,selected,onSelect,summary,title,timestamp}:Props) {
  const mark=useHostRpc(markDeliveryViewed,owner),cache=useQueryClient();
  const {visit}=review,marker=useRef<View>(null),inFlight=useRef(false);
  const [viewedHere,setViewedHere]=useState(false),[failed,setFailed]=useState(false);
  const failure=useFailure();
  const [attempt,retry]=useState(0);
  const canView=active&&!review.viewed&&!viewedHere&&review.archive!=="archived";
  const canObserve=canWatchVisibility(Platform.OS);
  const acknowledge=useCallback(async()=>{
    if(!canView||inFlight.current)return;
    inFlight.current=true;setFailed(false);
    try {
      const ok=await mark({run,node,visit});
      if(ok)setViewedHere(true);
      await Promise.all([
        cache.invalidateQueries({queryKey:["flow-room",host,run]}),
        cache.invalidateQueries({queryKey:["flow-index",host]}),
        cache.invalidateQueries({queryKey:["flow-sidebar-badges",host]}),
      ]);
      if(!ok)throw Error(tr("交付轮次已变更，请查看最新记录。"));
    } catch(e){setFailed(true);failure(e);}
    finally{inFlight.current=false;}
  },[canView,failure,mark,node,cache,host,run,visit]);
  useLayoutEffect(()=>{
    if(!canView||!selected||!canObserve||failed||!marker.current)return;
    return observeVisibleDelivery(Platform.OS,marker.current,()=>void acknowledge());
  },[canView,selected,canObserve,failed,acknowledge,attempt]);
  function viewDelivery(){
    if(!canObserve){void acknowledge();return;}
    onSelect();setFailed(false);retry(v=>v+1);
    scrollIntoView(Platform.OS,marker.current);
  }
  return <View ref={marker} collapsable={false} testID="coco-current-delivery" style={{minWidth:0}}>
    <DeliveryCard c={c} title={title} visit={visit} timestamp={timestamp}
      summary={summary} onPress={canView?viewDelivery:undefined}/>
  </View>;
}
