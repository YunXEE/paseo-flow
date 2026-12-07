import { Platform, Pressable, Text, TextInput, View, type TextInputProps } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { Execution } from "../shared/flow";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { fitDescriptionInput } from "./web";

export type Colors=PluginTheme["colors"];
export type WorkspaceChoice={id:string; project:string; projectName:string; name:string; cwd:string};
export function Button({c,title,onPress,active=false,disabled=false}:{c:Colors;title:string;onPress:()=>void;active?:boolean;disabled?:boolean}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{disabled,selected:active}} disabled={disabled} onPress={onPress}
    style={({pressed})=>({paddingHorizontal:11,paddingVertical:7,borderRadius:6,borderWidth:1,borderColor:active?c.accent:c.border,
      backgroundColor:active?c.surface2:c.surface1,opacity:disabled?.45:pressed?.75:1})}><Text style={{color:active?c.accent:c.foreground,fontSize:12,fontWeight:active?"600":"400"}}>{title}</Text></Pressable>;
}
export function Row({children}:{children:ReactNode}){return <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:6}}>{children}</View>}
export function Label({c,children,muted=false}:{c:Colors;children:ReactNode;muted?:boolean}){return <Text style={{color:muted?c.foregroundMuted:c.foreground,fontSize:muted?12:14,fontWeight:muted?"400":"600"}}>{children}</Text>}
export function Field({c,title,value,onChange,multi=false,autoGrow=false,hint,heading=false,maxLength,minHeight}:{c:Colors;title:string;value:string;onChange:(s:string)=>void;multi?:boolean;autoGrow?:boolean;hint?:string;heading?:boolean;maxLength?:number;minHeight?:number}) {
  const multiline=multi||autoGrow;
  const props:TextInputProps={accessibilityLabel:title,value,onChangeText:onChange,multiline,maxLength,placeholder:hint,placeholderTextColor:c.foregroundMuted,
    style:{backgroundColor:c.surface0,borderWidth:1,borderColor:c.border,borderRadius:6,padding:8,color:c.foreground,fontSize:13,
      minHeight:minHeight??(multiline?70:34),textAlignVertical:multiline?"top":"center"}};
  return <View style={{gap:6}}>
    <Label c={c} muted={!heading}>{title}</Label>
    {autoGrow?<DescriptionInput {...props}/>:<TextInput {...props}/>}
  </View>;
}
function DescriptionInput(props:TextInputProps) {
  const input=useRef<TextInput>(null), lastWidth=useRef(0);
  const [nativeHeight,setNativeHeight]=useState<number>();
  useLayoutEffect(()=>fitDescriptionInput(Platform.OS,input.current),[props.value]);
  return <TextInput {...props} ref={input} multiline scrollEnabled={false}
    onLayout={event=>{
      const width=event.nativeEvent.layout.width;
      if(width!==lastWidth.current){lastWidth.current=width;fitDescriptionInput(Platform.OS,input.current);}
    }}
    onContentSizeChange={Platform.OS==="web"?undefined:event=>setNativeHeight(Math.ceil(event.nativeEvent.contentSize.height)+2)}
    style={[props.style,{lineHeight:20,flexShrink:0},nativeHeight!==undefined&&{height:nativeHeight}]}/>;
}
const phaseLabels={pending:"未开始",running:"进行中",waiting:"待维护者答复",blocked:"阻断",done:"已完成"} as const;
export function nodePhaseLabel(state: Execution) {
  if (state.phase==="running" && state.launch!=="none") return "派发中";
  return phaseLabels[state.phase];
}
export const webhookSourceNames = { github: "GitHub 事件", custom: "自定义" } as const;
export const runLabels={active:"进行中",ready:"待你结束",closing:"正在结束",closed:"已结束"} as const;
export function runStatusLabel(status:keyof typeof runLabels,pendingArchive=0) {
  return pendingArchive > 0 ? runLabels[status] + " · " + pendingArchive + " 个会话待归档" : runLabels[status];
}
export const key=()=>Math.random().toString(36).slice(2,10)+"-"+Date.now().toString(36);
