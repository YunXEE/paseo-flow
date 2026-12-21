import { FlowTheme } from "./flow-theme";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { useRpc, type PluginClientContext, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { getRun, nativeDeliveryKind, nativeDeliveryReview, nativeDeliverySchema, type NativeDelivery } from "../shared/flow";
import { DeliveryCard } from "./flow-delivery-card";
import { openDeliveryTask } from "./flow-task-navigation";
import { useLocale } from "./i18n";

type Props = PluginTimelineItemProps<NativeDelivery> & {client:PluginClientContext};

// A transcript entry is an immutable receipt. Rendering it never acknowledges the delivery.
function TimelineDelivery({agentId,host,item,theme,timestamp,client}:Props) {
  useLocale();
  const record=item.data, c=theme.colors;
  const get=useRpc(getRun);
  const opening=useRef(false);
  useEffect(()=>()=>{opening.current=false;},[]);

  async function showRecord(){
    if(opening.current)return;
    opening.current=true;
    try {
      const run=agentId===record.agent ? await get({run:record.run}) : undefined;
      if(!opening.current)return;
      const workspace=run?.states[record.node]?.workspaceId;
      if(workspace && run && nativeDeliveryReview(run,agentId,record)){
        const target={run:record.run,agent:agentId,node:record.node,visit:record.visit,view:"records" as const};
        await openDeliveryTask(client,host.id,workspace,target);
      }
    } catch { /* An offline host or an unloaded workspace can still display the saved entry. */ }
    finally {opening.current=false;}
  }

  return <View style={{paddingVertical:6,minWidth:0}}>
    <DeliveryCard c={c} title={record.title} visit={record.visit} timestamp={timestamp}
      summary={record.summary} onPress={showRecord}/>
  </View>;
}

export function contributeDeliveryTimeline(client: PluginClientContext) {
  return client.addTimelineRenderer({kind:nativeDeliveryKind,version:1,schema:nativeDeliverySchema,
    Component:p=><FlowTheme theme={p.theme}><TimelineDelivery key={JSON.stringify([p.host.id,p.agentId,p.item.data.run,p.item.data.seq])} {...p} client={client}/></FlowTheme>});
}
