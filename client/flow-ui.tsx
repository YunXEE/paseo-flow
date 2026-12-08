import { Platform, Pressable, Text, TextInput, View, type PressableStateCallbackType, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { isWaitingForJoin, type Execution, type FlowNode } from "../shared/flow";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { fitDescriptionInput } from "./web";
import { statusPalette } from "./status-colors";

export type Colors=PluginTheme["colors"];
export const mono=Platform.select({web:"ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",ios:"Menlo",default:"monospace"});
export type WorkspaceChoice={id:string; project:string; projectName:string; name:string; cwd:string};
// React Native Web also reports hover. Native platforms leave it undefined.
export type Interaction=PressableStateCallbackType & {hovered?:boolean};
export type ButtonTone="default"|"primary"|"ghost";
export function Button({c,title,onPress,active=false,disabled=false,tone="default",icon}:{c:Colors;title:string;onPress:()=>void;active?:boolean;disabled?:boolean;
  tone?:ButtonTone;icon?:string}) {
  const primary=tone==="primary",ghost=tone==="ghost";
  // Paseo's accent is a deep green, too dark for text on the dark theme, so a selected button shows it in the border and a wash.
  const ink=primary?c.accentForeground:c.foreground;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{disabled,selected:active}} disabled={disabled} onPress={onPress}
    style={state=>{
      const {pressed,hovered}=state as Interaction, lit=!disabled&&(pressed||!!hovered);
      return {flexDirection:"row",alignItems:"center",gap:6,minHeight:30,paddingHorizontal:ghost?8:12,paddingVertical:5,borderRadius:7,borderWidth:1,overflow:"hidden",
        borderColor:primary||active?c.accent:ghost?"transparent":c.border,
        backgroundColor:primary?c.accent:active||lit?c.surface2:ghost?"transparent":c.surface1,
        opacity:disabled?.45:pressed?.8:primary&&hovered?.9:1};
    }}>
    {active&&!primary&&<View style={{position:"absolute",left:0,right:0,top:0,bottom:0,backgroundColor:c.accent,opacity:.22}}/>}
    {!!icon&&<Icon name={icon} size={14} color={primary||active?ink:ghost?c.foregroundMuted:c.foreground}/>}
    <Text style={{color:ink,fontSize:13,fontWeight:primary||active?"600":"500"}}>{title}</Text>
  </Pressable>;
}
export function Row({children}:{children:ReactNode}){return <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>{children}</View>}
export function Label({c,children,muted=false}:{c:Colors;children:ReactNode;muted?:boolean}){return <Text style={{color:muted?c.foregroundMuted:c.foreground,fontSize:muted?12:14,fontWeight:muted?"400":"600"}}>{children}</Text>}
// A pill tinted by `tone`: the text takes the color and the fill takes a faint wash of it.
export function Badge({tone,children,dot=false}:{tone:string;children:ReactNode;dot?:boolean}) {
  return <View style={{flexDirection:"row",alignItems:"center",gap:5,paddingHorizontal:8,paddingVertical:1,borderRadius:999,overflow:"hidden"}}>
    <View style={{position:"absolute",left:0,right:0,top:0,bottom:0,backgroundColor:tone,opacity:.16}}/>
    {dot&&<View style={{width:6,height:6,borderRadius:3,backgroundColor:tone}}/>}
    <Text numberOfLines={1} style={{color:tone,fontSize:12,lineHeight:20,fontWeight:"600"}}>{children}</Text>
  </View>;
}
export function Card({c,children,style}:{c:Colors;children:ReactNode;style?:StyleProp<ViewStyle>}) {
  return <View style={[{gap:12,padding:16,borderRadius:10,borderWidth:1,borderColor:c.border,backgroundColor:c.surface1},style]}>{children}</View>;
}
export function Heading({c,children,size=14}:{c:Colors;children:ReactNode;size?:number}) {
  return <Text accessibilityRole="header" style={{color:c.foreground,fontSize:size,lineHeight:Math.round(size*1.45),fontWeight:"600"}}>{children}</Text>;
}
export interface TabItem { key:string; title:string; disabled?:boolean }
export function Tabs({c,items,active,onSelect,trailing}:{c:Colors;items:readonly TabItem[];active:string|null;onSelect:(key:string)=>void;trailing?:ReactNode}) {
  return <View accessibilityRole="tablist" style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:20,paddingHorizontal:16,minHeight:42,borderBottomWidth:1,borderColor:c.border}}>
    {items.map(item=>{
      const selected=item.key===active;
      return <Pressable key={item.key} accessibilityRole="tab" accessibilityLabel={item.title} accessibilityState={{selected,disabled:item.disabled}}
        disabled={item.disabled} onPress={()=>onSelect(item.key)}
        style={{minHeight:42,justifyContent:"center",borderBottomWidth:2,marginBottom:-1,borderColor:selected?c.accent:"transparent",opacity:item.disabled?.4:1}}>
        {state=><Text style={{fontSize:13,fontWeight:selected?"600":"500",
          color:selected||(state as Interaction).hovered?c.foreground:c.foregroundMuted}}>{item.title}</Text>}
      </Pressable>;
    })}
    {trailing&&<View style={{marginLeft:"auto"}}>{trailing}</View>}
  </View>;
}
// A rounded, pressable status pill: a colored dot and a short text.
export function Chip({c,tone,title,onPress}:{c:Colors;tone:string;title:string;onPress:()=>void}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress}
    style={state=>({flexDirection:"row",alignItems:"center",gap:7,minHeight:28,maxWidth:"100%",paddingHorizontal:11,borderRadius:999,borderWidth:1,borderColor:tone,
      backgroundColor:state.pressed||(state as Interaction).hovered?c.surface2:c.surface1})}>
    <View style={{width:7,height:7,borderRadius:4,backgroundColor:tone}}/>
    <Text numberOfLines={1} style={{color:c.foreground,fontSize:12,fontWeight:"500",flexShrink:1}}>{title}</Text>
  </Pressable>;
}
// "blocked" is only stuck for an agent. A human node waits there for the maintainer's choice, a webhook for its event,
// and a join for its other branches.
export type PhaseKey=Execution["phase"]|"joining";
export function phaseKey(state?:Execution,kind?:FlowNode["kind"]):PhaseKey {
  if(!state)return "pending";
  if(state.phase!=="blocked")return state.phase;
  if(isWaitingForJoin(state))return "joining";
  return kind==="human"||kind==="webhook"?"waiting":"blocked";
}
// Status colors follow Paseo's sidebar dots: blue runs, amber waits for the maintainer, red is stuck.
export function phaseTones(c:Colors):Record<PhaseKey,string> {
  const palette=statusPalette(c);
  return {pending:c.foregroundMuted,running:palette.running,waiting:palette.needs_input,blocked:palette.failed,joining:c.statusWarning,done:c.statusSuccess};
}
export const phaseTone=(c:Colors,state?:Execution,kind?:FlowNode["kind"])=>phaseTones(c)[phaseKey(state,kind)];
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
// The run room's word for a node's state: a submission waits for acceptance and a human node for the maintainer's choice.
export function nodeStatusLabel(state: Execution, kind?: FlowNode["kind"]) {
  if (state.phase==="waiting" && state.pendingSubmission) return "待验收";
  if (kind==="human" && state.phase==="blocked" && !isWaitingForJoin(state)) return "待你判断";
  return nodePhaseLabel(state);
}
export const webhookSourceNames = { github: "GitHub 事件", custom: "自定义" } as const;
export const runLabels={active:"进行中",ready:"待你结束",closing:"正在结束",closed:"已结束"} as const;
export function runStatusLabel(status:keyof typeof runLabels,pendingArchive=0) {
  return pendingArchive > 0 ? runLabels[status] + " · " + pendingArchive + " 个会话待归档" : runLabels[status];
}
export const key=()=>Math.random().toString(36).slice(2,10)+"-"+Date.now().toString(36);
