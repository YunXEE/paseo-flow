import { useQuery } from "@tanstack/react-query";
import { View } from "react-native";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { useRpc, type PluginClientContext, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { getRun, nativeDeliveryKind, nativeDeliveryReview, nativeDeliverySchema, type NativeDelivery } from "../shared/flow";
import { DeliveryRecord } from "./flow-delivery-record";
import { deliveryMarkdown } from "./flow-history";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { useFlowUpdates } from "./flow-room-query";
import { Label } from "./flow-ui";
import { tr, useLocale } from "./i18n";

function TimelineDelivery({agentId,host,item,theme}: PluginTimelineItemProps<NativeDelivery>) {
  useLocale();
  const record = item.data, c = theme.colors;
  const get = useRpc(getRun);
  const {ref,visible} = useFlowVisibility();
  const live=useFlowUpdates(visible?[host.id]:[]).has(host.id);
  const run = useQuery({
    queryKey:["flow-room",host.id,record.run], queryFn:()=>get({run:record.run}), retry:false, refetchOnMount:"always",
    enabled:visible, staleTime:0, notifyOnChangeProps:visible?undefined:[],
    refetchInterval:visible?query=>{
      const snapshot=query.state.data;
      // A graph request already in flight when this native row arrived may predate its delivery.
      if(!snapshot||(snapshot.messages.at(-1)?.seq??0)<record.seq)return 2500;
      const current=nativeDeliveryReview(snapshot,agentId,record);
      return !live&&current&&current.archive!=="archived"?5000:false;
    }:false,
  });
  const review = run.data && nativeDeliveryReview(run.data,agentId,record);
  return <View ref={ref} collapsable={false} style={{paddingVertical:6,gap:4}}>
    <Label c={c} muted>{tr("{title} · 第 {visit} 次交付",{title:record.title,visit:record.visit})}</Label>
    {review ? <DeliveryRecord key={record.seq} c={c} host={host.id} run={record.run} node={record.node} review={review}
      active={visible} selected onSelect={()=>{}} summary={record.summary}/> :
      <Markdown>{deliveryMarkdown(record.summary)}</Markdown>}
  </View>;
}

export function contributeDeliveryTimeline(client: PluginClientContext) {
  return client.addTimelineRenderer({kind:nativeDeliveryKind,version:1,schema:nativeDeliverySchema,Component:TimelineDelivery});
}
