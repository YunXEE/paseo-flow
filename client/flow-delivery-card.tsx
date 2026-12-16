import { Platform, Pressable, Text, View } from "react-native";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { workspaceTitle } from "../shared/flow-title";
import { deliveryContent } from "./flow-history";
import { Card, deliveryTextStyle, type Colors, type Interaction } from "./flow-ui";
import { statusPalette } from "./status-colors";
import { hasTextSelection, isNestedControl } from "./web";
import { tr } from "./i18n";

type Props = {
  c:Colors; title:string; visit?:number; timestamp?:Date; summary:string; onPress?:()=>void;
};

/** Both the conversation and node history show the same receipt, independent of session archival. */
export function DeliveryCard({c,title,visit,timestamp,summary,onPress}:Props) {
  const {body,label,pending}=deliveryContent(summary);
  const heading=workspaceTitle(title)+(visit?" · "+tr("第 {visit} 次交付",{visit}):"");
  const time=timestamp?.toTimeString().slice(0,5);
  const meta={color:c.foregroundMuted,fontSize:12,lineHeight:17,flexShrink:0};
  const bodyStyle=Platform.OS==="web"?{...deliveryTextStyle,textAlign:"left",color:c.foreground}:deliveryTextStyle;
  const content=<>
    <View style={{flexDirection:"row",alignItems:"flex-start",minWidth:0}}>
      <Text style={{...meta,flexShrink:1,minWidth:0}}>{heading}</Text>
      {!!time&&<Text style={{...meta,marginLeft:"auto",paddingLeft:8}}>{time}</Text>}
    </View>
    {!!label&&<Text style={{fontWeight:"500",fontSize:14,lineHeight:20,color:pending?statusPalette(c).needs_input:c.statusSuccess}}>{label}</Text>}
    {!!body&&<View style={bodyStyle}><Markdown>{body}</Markdown></View>}
  </>;
  const inset={gap:10,padding:16,borderRadius:10};
  return <Card c={c} style={{gap:0,padding:0,borderRadius:11,minWidth:0}}>
    {onPress?<Pressable accessibilityRole="button"
      accessibilityLabel={heading+" · "+(label?label+" · ":"")+tr("查看本次交付")}
      onPress={event=>{
        if(!event.defaultPrevented&&!isNestedControl(event.target,event.currentTarget)&&!hasTextSelection(Platform.OS))onPress();
      }}
      style={state=>({...inset,backgroundColor:state.pressed||(state as Interaction).hovered?c.surface2:"transparent"})}>
      {content}
    </Pressable>:<View style={inset}>{content}</View>}
  </Card>;
}
