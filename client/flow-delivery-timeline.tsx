import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { useRpc, type PluginClientContext, type PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { getRun, nativeDeliveryKind, nativeDeliveryReview, nativeDeliverySchema, type NativeDelivery } from "../shared/flow";
import { workspaceTitle } from "../shared/flow-title";
import { deliveryContent, deliveryExcerpt } from "./flow-history";
import { openDeliveryTask } from "./flow-task-navigation";
import { Card, deliveryTextStyle, type Interaction } from "./flow-ui";
import { statusPalette } from "./status-colors";
import { tr, useLocale } from "./i18n";

type Props = PluginTimelineItemProps<NativeDelivery> & {client:PluginClientContext};

// A transcript entry is an immutable receipt. Reading the two-line excerpt never acknowledges the full delivery.
function TimelineDelivery({agentId,host,item,theme,timestamp,client}:Props) {
  useLocale();
  const record=item.data, c=theme.colors;
  const {body,label,pending}=deliveryContent(record.summary);
  const title=workspaceTitle(record.title);
  const visit=tr("第 {visit} 次交付",{visit:record.visit});
  const time=timestamp.toTimeString().slice(0,5);
  const meta={color:c.foregroundMuted,fontSize:12,lineHeight:17,flexShrink:0};
  const get=useRpc(getRun);
  const [expanded,expand]=useState(false);
  const opening=useRef(false);
  useEffect(()=>()=>{opening.current=false;},[]);

  async function showRecord(){
    if(expanded){expand(false);return;}
    if(opening.current)return;
    opening.current=true;
    try {
      const run=agentId===record.agent ? await get({run:record.run}) : undefined;
      if(!opening.current)return;
      const workspace=run?.states[record.node]?.workspaceId;
      if(workspace && run && nativeDeliveryReview(run,agentId,record)){
        const target={run:record.run,agent:agentId,node:record.node,visit:record.visit,view:"records" as const};
        if(await openDeliveryTask(client,host.id,workspace,target))return;
      }
    } catch { /* An offline host or an unloaded workspace can still display the saved entry. */ }
    finally {opening.current=false;}
    // Never route an earlier visit to today's task or mark a different submission as viewed.
    expand(true);
  }

  return <View style={{paddingVertical:6,minWidth:0}}>
    <Card c={c} style={{gap:0,padding:0,borderRadius:11,minWidth:0}}>
      <Pressable accessibilityRole="button" accessibilityState={{expanded}}
        accessibilityLabel={title+" · "+visit+" · "+(label?label+" · ":"")+(expanded?tr("收起"):tr("查看本次交付"))}
        onPress={()=>void showRecord()}
        style={state=>({gap:10,padding:16,borderRadius:10,
          backgroundColor:state.pressed||(state as Interaction).hovered?c.surface2:"transparent"})}>
        <View style={{flexDirection:"row",alignItems:"center",minWidth:0}}>
          <Text numberOfLines={1} style={{...meta,flexShrink:1,minWidth:0}}>{title}</Text>
          <Text numberOfLines={1} style={meta}>{" · "+visit}</Text>
          <Text numberOfLines={1} style={{...meta,marginLeft:"auto",paddingLeft:8}}>{time}</Text>
        </View>
        {!!label&&<Text style={{fontWeight:"500",fontSize:14,lineHeight:20,color:pending?statusPalette(c).needs_input:c.statusSuccess}}>{label}</Text>}
        {!expanded&&!!body&&<Text numberOfLines={2} style={{color:c.foreground,fontSize:14,lineHeight:22}}>{deliveryExcerpt(body)}</Text>}
      </Pressable>
      {expanded&&<View style={[deliveryTextStyle,{paddingHorizontal:16,paddingBottom:16}]}><Markdown>{body}</Markdown></View>}
    </Card>
  </View>;
}

export function contributeDeliveryTimeline(client: PluginClientContext) {
  return client.addTimelineRenderer({kind:nativeDeliveryKind,version:1,schema:nativeDeliverySchema,
    Component:p=><TimelineDelivery key={JSON.stringify([p.host.id,p.agentId,p.item.data.run,p.item.data.seq])} {...p} client={client}/>});
}
