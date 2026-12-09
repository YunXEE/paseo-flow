import { Children, isValidElement, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, Switch, Text, TextInput, View, processColor, type PressableStateCallbackType, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal, type ModalComponent } from "@getpaseo/plugin/client/ui";
import { isWaitingForJoin, type Execution, type FlowNode, type Run } from "../shared/flow";
import { coarsePointer, fitDescriptionInput } from "./web";
import { statusPalette } from "./status-colors";
import { StatusMark, type StatusTone } from "./status-mark";

export type Colors=PluginTheme["colors"];
export type { StatusTone };
export const mono=Platform.select({web:"ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",ios:"Menlo",default:"monospace"});
export type WorkspaceChoice={id:string; project:string; projectName:string; name:string; cwd:string};
// React Native Web also reports hover. Native platforms leave it undefined.
export type Interaction=PressableStateCallbackType & {hovered?:boolean};

function channels(color:string) {
  const value=processColor(color);
  return typeof value==="number"?[(value>>>16)&255,(value>>>8)&255,value&255]:null;
}
function mix(from:string,to:string,amount:number) {
  const a=channels(from),b=channels(to);
  return a&&b?"rgb("+a.map((v,i)=>Math.round(v+(b[i]-v)*amount)).join(",")+")":from;
}
type Tokens={dim:boolean;raised:string;outline:string;highlight:string};
const tokenCache=new WeakMap<Colors,Tokens>();
// Paseo keeps two more surfaces than it hands to plugins: filled controls sit on surface3 and outlines on borderAccent.
// Both step from surface2 and border toward the text color by about as much as Paseo's own palettes do.
export function tokens(c:Colors):Tokens {
  let found=tokenCache.get(c);
  if(!found){
    const dim=statusPalette(c).dim;
    found={dim,raised:mix(c.surface2,c.foreground,dim?.13:.075),outline:dim?mix(c.border,c.foreground,.05):c.border,
      highlight:dim?"rgba(255,255,255,0.08)":"rgba(0,0,0,0.06)"};
    tokenCache.set(c,found);
  }
  return found;
}
let touchSizing:boolean|undefined;
// Like Paseo, controls are touch-sized on phones and touch-first screens, read once at startup.
export function controlHeight(size:"md"|"sm"="md") {
  touchSizing??=coarsePointer(Platform.OS);
  return size==="md"?touchSizing?44:32:touchSizing?32:28;
}
const fill={position:"absolute",left:0,right:0,top:0,bottom:0} as const;

/**
 * Paseo's button. `primary` is the one accent action on a surface, `secondary` the everyday filled button,
 * `outline` a low-key row action, `ghost` chrome such as Back, and `danger` the confirm inside a destructive dialog.
 * `active` marks a pressed toggle. `grow` shares a row equally with the other growing buttons.
 */
export type ButtonTone="primary"|"secondary"|"outline"|"ghost"|"danger";
export function Button({c,title,onPress,active=false,disabled=false,tone="secondary",icon,size="md",grow=false,iconOnly=false,label,testID}:{c:Colors;title:string;onPress:()=>void;
  active?:boolean;disabled?:boolean;tone?:ButtonTone;icon?:string;size?:"md"|"sm";grow?:boolean;iconOnly?:boolean;label?:string;testID?:string}) {
  const t=tokens(c), height=controlHeight(size);
  const solid=tone==="primary"||tone==="danger";
  const background=tone==="primary"?c.accent:tone==="danger"?c.statusDanger:tone==="secondary"?t.raised:"transparent";
  const strong=tone==="primary"?c.accentForeground:tone==="danger"?t.dim?c.surface0:"#ffffff":c.foreground;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label??title} accessibilityState={{disabled,selected:active}} disabled={disabled} onPress={onPress}
    style={state=>({flexDirection:"row",alignItems:"center",justifyContent:"center",gap:8,height,minWidth:height,
      paddingHorizontal:iconOnly?0:size==="sm"?12:16,borderRadius:height/2,borderWidth:1,overflow:"hidden",
      borderColor:active&&!solid?c.accent:tone==="outline"?t.outline:background,backgroundColor:background,
      ...(grow?{flexGrow:1,flexShrink:1,flexBasis:0,minWidth:0}:null),
      opacity:disabled?.5:state.pressed?.85:1})}>
    {state=>{
      const hovered=!disabled&&!!(state as Interaction).hovered;
      // Paseo's accent is a deep green, too dark for text on the dark theme, so a pressed toggle shows it in the border and a wash.
      const ink=solid||active||(tone==="ghost"?hovered:true)?strong:c.foregroundMuted;
      return <>
        {(active&&!solid||hovered)&&<View style={[fill,{backgroundColor:active&&!solid?c.accent:t.highlight,opacity:active&&!solid?.22:1}]}/>}
        {!!icon&&<Icon name={icon} size={size==="sm"?14:16} color={ink}/>}
        {!iconOnly&&<Text numberOfLines={1} style={{color:ink,fontSize:size==="sm"?12:14,fontWeight:"500",flexShrink:1}}>{title}</Text>}
      </>;
    }}
  </Pressable>;
}
export function Row({children}:{children:ReactNode}){return <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>{children}</View>}
/** One line of buttons that share its width, for pairs and triples that belong together. */
export function Group({children}:{children:ReactNode}){return <View style={{flexDirection:"row",alignItems:"center",gap:8}}>{children}</View>}
export function Label({c,children,muted=false}:{c:Colors;children:ReactNode;muted?:boolean}){return <Text style={{color:muted?c.foregroundMuted:c.foreground,fontSize:muted?12:14,fontWeight:muted?"400":"500"}}>{children}</Text>}
// A pill tinted by `tone`: the text takes the color and the fill takes a faint wash of it.
export function Badge({tone,children,dot=false}:{tone:string;children:ReactNode;dot?:boolean}) {
  return <View style={{flexDirection:"row",alignItems:"center",gap:5,paddingHorizontal:8,paddingVertical:1,borderRadius:999,overflow:"hidden"}}>
    <View style={[fill,{backgroundColor:tone,opacity:.16}]}/>
    {dot&&<View style={{width:6,height:6,borderRadius:3,backgroundColor:tone}}/>}
    <Text numberOfLines={1} style={{color:tone,fontSize:12,lineHeight:20}}>{children}</Text>
  </View>;
}
/** Paseo's status pill: a neutral shell, the status mark in front and the words in muted text. */
export function StatusBadge({c,tone,children}:{c:Colors;tone:StatusTone;children:ReactNode}) {
  return <View style={{flexDirection:"row",alignItems:"center",gap:4,minHeight:22,paddingLeft:4,paddingRight:8,borderRadius:999,borderWidth:1,borderColor:c.border,backgroundColor:tokens(c).raised}}>
    <StatusMark c={c} tone={tone}/>
    <Text numberOfLines={1} style={{color:c.foregroundMuted,fontSize:12,lineHeight:18}}>{children}</Text>
  </View>;
}
export function Card({c,children,style}:{c:Colors;children:ReactNode;style?:StyleProp<ViewStyle>}) {
  return <View style={[{gap:12,padding:16,borderRadius:10,borderWidth:1,borderColor:c.border,backgroundColor:c.surface1},style]}>{children}</View>;
}
export function Heading({c,children,size=14}:{c:Colors;children:ReactNode;size?:number}) {
  return <Text accessibilityRole="header" style={{color:c.foreground,fontSize:size,lineHeight:Math.round(size*1.45),fontWeight:"500"}}>{children}</Text>;
}
/** A section title with its actions on the same line, so a section never opens with a lone button. */
export function SectionHeader({c,title,detail,trailing}:{c:Colors;title:string;detail?:string;trailing?:ReactNode}) {
  return <View style={{flexDirection:"row",alignItems:"center",gap:8,minHeight:controlHeight("sm")}}>
    <Text accessibilityRole="header" style={{color:c.foreground,fontSize:14,fontWeight:"500"}}>{title}</Text>
    {!!detail&&<Text numberOfLines={1} style={{color:c.foregroundMuted,fontSize:12,flexShrink:1}}>{detail}</Text>}
    {!!trailing&&<View style={{marginLeft:"auto",flexDirection:"row",alignItems:"center",gap:8}}>{trailing}</View>}
  </View>;
}
/** Rows that belong together share one card, with a divider between rows. */
export function ListCard({c,children}:{c:Colors;children:ReactNode}) {
  const rows=Children.toArray(children);
  return <View style={{borderRadius:12,borderWidth:1,borderColor:c.border,backgroundColor:c.surface1,overflow:"hidden"}}>
    {rows.map((row,i)=><View key={isValidElement(row)&&row.key!=null?row.key:i} style={i?{borderTopWidth:1,borderColor:c.border}:undefined}>{row}</View>)}
  </View>;
}
export function ListRow({c,leading,title,detail,onPress,trailing,label}:{c:Colors;leading?:ReactNode;title:string;detail?:ReactNode;
  onPress?:()=>void;trailing?:ReactNode;label?:string}) {
  const t=tokens(c);
  return <View style={{flexDirection:"row",alignItems:"center"}}>
    <Pressable accessibilityRole={onPress?"button":undefined} accessibilityLabel={label??title} disabled={!onPress} onPress={onPress}
      style={state=>({flex:1,minWidth:0,flexDirection:"row",alignItems:"center",gap:12,minHeight:56,paddingVertical:10,paddingLeft:16,paddingRight:trailing?8:16,
        backgroundColor:onPress&&(state.pressed||(state as Interaction).hovered)?t.highlight:"transparent"})}>
      {leading}
      <View style={{flex:1,minWidth:0,gap:2}}>
        <Text numberOfLines={2} style={{color:c.foreground,fontSize:14,lineHeight:20}}>{title}</Text>
        {detail!=null&&detail!==false&&<Text numberOfLines={2} style={{color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{detail}</Text>}
      </View>
    </Pressable>
    {!!trailing&&<View style={{flexDirection:"row",alignItems:"center",gap:4,paddingRight:8}}>{trailing}</View>}
  </View>;
}
/** A row that opens and closes the part below it. Its chevron turns down while open. */
export function Disclosure({c,title,detail,open,onToggle,inset=16}:{c:Colors;title:string;detail?:string;open:boolean;onToggle:()=>void;inset?:number}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{expanded:open}} onPress={onToggle}
    style={state=>({flexDirection:"row",alignItems:"center",gap:8,minHeight:controlHeight(),paddingHorizontal:inset,
      backgroundColor:state.pressed||(state as Interaction).hovered?tokens(c).highlight:"transparent"})}>
    <Text style={{flex:1,color:c.foreground,fontSize:14}}>{title}</Text>
    {!!detail&&<Text style={{color:c.foregroundMuted,fontSize:12}}>{detail}</Text>}
    <View style={{transform:[{rotate:open?"90deg":"0deg"}]}}><Icon name="ChevronRight" size={14} color={c.foregroundMuted}/></View>
  </Pressable>;
}
/** One choice out of a few, in Paseo's recessed track with a raised thumb. */
export function Segmented<K extends string>({c,items,value,onChange,size="md",grow=false,disabled=false}:{c:Colors;
  items:readonly {key:K;title:string;icon?:string;disabled?:boolean}[];value:K|null;onChange:(key:K)=>void;size?:"md"|"sm";grow?:boolean;disabled?:boolean}) {
  const t=tokens(c), height=controlHeight(size), inset=2;
  return <View accessibilityRole="radiogroup" style={{flexDirection:"row",alignSelf:grow?"stretch":"flex-start",maxWidth:"100%",height,padding:inset,
    borderRadius:height/2,backgroundColor:c.surface2,opacity:disabled?.5:1}}>
    {items.map(item=>{
      const selected=item.key===value, off=disabled||!!item.disabled;
      return <Pressable key={item.key} accessibilityRole="radio" accessibilityLabel={item.title} accessibilityState={{checked:selected,disabled:off}}
        disabled={off} onPress={()=>onChange(item.key)}
        style={state=>({flexDirection:"row",alignItems:"center",justifyContent:"center",gap:6,minWidth:0,paddingHorizontal:size==="sm"?10:14,
          borderRadius:height/2-inset,...(grow?{flexGrow:1,flexShrink:1,flexBasis:0}:{flexShrink:1}),
          backgroundColor:selected?t.dim?t.raised:c.surface0:(state as Interaction).hovered&&!off?t.highlight:"transparent",
          ...(selected&&!t.dim?{shadowColor:"#000",shadowOpacity:.1,shadowRadius:2,shadowOffset:{width:0,height:1}}:null),
          opacity:item.disabled?.5:1})}>
        {!!item.icon&&<Icon name={item.icon} size={14} color={selected?c.foreground:c.foregroundMuted}/>}
        <Text numberOfLines={1} style={{color:selected?c.foreground:c.foregroundMuted,fontSize:size==="sm"?12:14,fontWeight:"500",flexShrink:1}}>{item.title}</Text>
      </Pressable>;
    })}
  </View>;
}
/** An on/off setting: its words on the left, a switch on the right. */
export function ToggleRow({c,title,detail,value,onChange,disabled=false}:{c:Colors;title:string;detail?:string;value:boolean;onChange:(value:boolean)=>void;disabled?:boolean}) {
  const t=tokens(c), thumb=value?c.accentForeground:t.dim?c.foreground:"#ffffff";
  return <View style={{flexDirection:"row",alignItems:"center",gap:12,minHeight:controlHeight(),opacity:disabled?.5:1}}>
    <View style={{flex:1,minWidth:0,gap:2}}>
      <Text style={{color:c.foreground,fontSize:14,lineHeight:20}}>{title}</Text>
      {!!detail&&<Text style={{color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{detail}</Text>}
    </View>
    <Switch accessibilityLabel={title} value={value} disabled={disabled} onValueChange={onChange} ios_backgroundColor={t.raised}
      trackColor={{false:t.raised,true:c.accent}} thumbColor={thumb}
      {...{activeTrackColor:c.accent,activeThumbColor:thumb} as object}/>
  </View>;
}
/** The last row of a list the user adds to. */
export function AddRow({c,title,onPress,disabled=false}:{c:Colors;title:string;onPress:()=>void;disabled?:boolean}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress}
    style={state=>({flexDirection:"row",alignItems:"center",gap:8,minHeight:controlHeight(),paddingHorizontal:14,borderRadius:10,
      borderWidth:1,borderStyle:"dashed",borderColor:c.border,opacity:disabled?.5:1,
      backgroundColor:!disabled&&(state.pressed||(state as Interaction).hovered)?tokens(c).highlight:"transparent"})}>
    <Icon name="Plus" size={14} color={c.foregroundMuted}/>
    <Text style={{color:c.foregroundMuted,fontSize:14}}>{title}</Text>
  </Pressable>;
}
/** Paseo confirms destructive actions in a dialog. Hosts without one get the same content in place. */
export function Confirm({c,title,message,action,busy=false,error,danger=true,onConfirm,onCancel}:{c:Colors;title:string;message:ReactNode;action:string;
  busy?:boolean;error?:string;danger?:boolean;onConfirm:()=>void;onCancel:()=>void}) {
  const body=<>
    <Text style={{color:c.foreground,fontSize:14,lineHeight:21}}>{message}</Text>
    {!!error&&<Text accessibilityRole="alert" selectable style={{color:c.statusDanger,fontSize:12,lineHeight:17}}>{error}</Text>}
    <Group><Button c={c} title="取消" grow disabled={busy} onPress={onCancel}/>
      <Button c={c} title={action} tone={danger?"danger":"primary"} grow disabled={busy} onPress={onConfirm}/></Group>
  </>;
  const Dialog=Modal as ModalComponent|undefined;
  if(Dialog)return <Dialog title={title} open onOpenChange={open=>{if(!open&&!busy)onCancel();}}><Dialog.Content>{body}</Dialog.Content></Dialog>;
  return <Card c={c}><Heading c={c}>{title}</Heading>{body}</Card>;
}
// `label` names the tab for assistive tech when its visible title is a short form.
export interface TabItem { key:string; title:string; label?:string; disabled?:boolean }
export function Tabs({c,items,active,onSelect,trailing}:{c:Colors;items:readonly TabItem[];active:string|null;onSelect:(key:string)=>void;trailing?:ReactNode}) {
  return <View accessibilityRole="tablist" style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:20,paddingHorizontal:16,minHeight:42,borderBottomWidth:1,borderColor:c.border}}>
    {items.map(item=>{
      const selected=item.key===active;
      return <Pressable key={item.key} accessibilityRole="tab" accessibilityLabel={item.label??item.title} accessibilityState={{selected,disabled:item.disabled}}
        disabled={item.disabled} onPress={()=>onSelect(item.key)}
        style={{minHeight:42,justifyContent:"center",borderBottomWidth:2,marginBottom:-1,borderColor:selected?c.accent:"transparent",opacity:item.disabled?.4:1}}>
        {state=><Text style={{fontSize:13,fontWeight:"500",
          color:selected||(state as Interaction).hovered?c.foreground:c.foregroundMuted}}>{item.title}</Text>}
      </Pressable>;
    })}
    {trailing&&<View style={{marginLeft:"auto"}}>{trailing}</View>}
  </View>;
}
// A pressable pill for something waiting on the maintainer: its status mark and a short text.
export function Chip({c,tone,title,onPress}:{c:Colors;tone:StatusTone;title:string;onPress:()=>void}) {
  const t=tokens(c), height=controlHeight("sm");
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress}
    style={state=>({flexDirection:"row",alignItems:"center",gap:6,height,maxWidth:"100%",paddingLeft:8,paddingRight:12,borderRadius:height/2,
      borderWidth:1,borderColor:t.outline,backgroundColor:state.pressed||(state as Interaction).hovered?t.highlight:"transparent"})}>
    <StatusMark c={c} tone={tone}/>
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
  return {pending:c.foregroundMuted,running:palette.running,waiting:palette.needs_input,blocked:palette.failed,joining:c.foregroundMuted,done:c.statusSuccess};
}
export const phaseTone=(c:Colors,state?:Execution,kind?:FlowNode["kind"])=>phaseTones(c)[phaseKey(state,kind)];
/** The Paseo mark for a node's state. A join waiting on other branches rests like a node that has not started. */
export function phaseStatus(key:PhaseKey):StatusTone {
  return key==="running"?"running":key==="waiting"?"needs_input":key==="blocked"?"failed":key==="done"?"success":"idle";
}
export const nodeStatus=(state?:Execution,kind?:FlowNode["kind"])=>phaseStatus(phaseKey(state,kind));
/** A run turns while it works, asks for you while a node waits on a decision, and settles once its path is done. */
export function runStatus(status:Run["status"],decisions=0,pendingArchive=0):StatusTone {
  if(status==="active")return decisions>0?"needs_input":"running";
  if(status==="closing")return "running";
  return status==="ready"||pendingArchive>0?"success":"idle";
}
/** A labelled text input. `trailing` puts a small action at the end of the label line. */
export function Field({c,title,value,onChange,multi=false,autoGrow=false,hint,heading=false,maxLength,minHeight,trailing}:{c:Colors;title:string;value:string;onChange:(s:string)=>void;multi?:boolean;autoGrow?:boolean;hint?:string;heading?:boolean;maxLength?:number;minHeight?:number;trailing?:ReactNode}) {
  const multiline=multi||autoGrow;
  const props:TextInputProps={accessibilityLabel:title,value,onChangeText:onChange,multiline,maxLength,placeholder:hint,placeholderTextColor:c.foregroundMuted,
    style:{backgroundColor:c.surface0,borderWidth:1,borderColor:c.border,borderRadius:6,padding:8,color:c.foreground,fontSize:13,
      minHeight:minHeight??(multiline?70:34),textAlignVertical:multiline?"top":"center"}};
  const label=<Label c={c} muted={!heading}>{title}</Label>;
  return <View style={{gap:6}}>
    {trailing?<View style={{flexDirection:"row",alignItems:"center",gap:8}}><View style={{flex:1,minWidth:0}}>{label}</View>{trailing}</View>:label}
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
// Paseo's words where Flow means the same thing: "运行中" while work runs, "正在启动" while it starts.
const phaseLabels={pending:"未开始",running:"运行中",waiting:"待维护者答复",blocked:"阻断",done:"已完成"} as const;
export function nodePhaseLabel(state: Execution) {
  if (state.phase==="running" && state.launch!=="none") return "正在启动";
  return phaseLabels[state.phase];
}
// The run room's word for a node's state: a submission waits for acceptance and a human node for the maintainer's choice.
export function nodeStatusLabel(state: Execution, kind?: FlowNode["kind"]) {
  if (state.phase==="waiting" && state.pendingSubmission) return "待验收";
  if (kind==="human" && state.phase==="blocked" && !isWaitingForJoin(state)) return "待你判断";
  if (state.phase==="blocked" && isWaitingForJoin(state)) return "等待汇合";
  return nodePhaseLabel(state);
}
export const webhookSourceNames = { github: "GitHub 事件", custom: "自定义" } as const;
export const runLabels={active:"运行中",ready:"待你结束",closing:"正在结束",closed:"已结束"} as const;
export function runStatusLabel(status:keyof typeof runLabels,pendingArchive=0) {
  return pendingArchive > 0 ? runLabels[status] + " · " + pendingArchive + " 个会话待归档" : runLabels[status];
}
/** "12月3日 23:32", with the year once it is not this year's. */
export function shortTime(value:string|number) {
  const at=new Date(value), now=new Date();
  if(Number.isNaN(at.getTime()))return String(value);
  const pad=(n:number)=>String(n).padStart(2,"0");
  return (at.getFullYear()!==now.getFullYear()?at.getFullYear()+"年":"")+(at.getMonth()+1)+"月"+at.getDate()+"日 "+pad(at.getHours())+":"+pad(at.getMinutes());
}
export const key=()=>Math.random().toString(36).slice(2,10)+"-"+Date.now().toString(36);
