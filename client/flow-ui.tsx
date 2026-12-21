import { Text, useFlowTheme } from "./flow-theme";
import { Icon } from "./flow-icon";
import { Children, forwardRef, isValidElement, useCallback, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Platform, Pressable, ScrollView, TextInput, View, type PressableStateCallbackType, type ScrollViewProps, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { Modal, TextInput as PaseoInput, useToast, type ModalComponent } from "@getpaseo/plugin/client/ui";
import { attentionKind, attentionLabels, progressKey, sessionActivity, sessionLabels, type Execution, type FlowNode, type ProgressKey, type Run, type SessionActivity } from "../shared/flow";
import { fitDescriptionInput, scrollbarGutter, showsFocusRing } from "./web";
import { needsShortTabs, tabPadding } from "./flow-pane-layout";
import { statusPalette } from "./status-colors";
import { phaseTones } from "./run-progress";
import { StatusMark, type StatusTone } from "./status-mark";
import { profileIcon } from "./profile-identity";
import { MenuRow } from "./popover";
import { shortDate, tr, trText } from "./i18n";

export type Colors=PluginTheme["colors"];
export type { StatusTone };
export const mono=Platform.select({web:"ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",ios:"Menlo",default:"monospace"});
export type WorkspaceChoice={id:string; project:string; projectName:string; name:string; cwd:string; git?:boolean};
// React Native Web also reports hover. Native platforms leave it undefined.
export type Interaction=PressableStateCallbackType & {hovered?:boolean};

export const tokens=statusPalette;
export function controlHeight(size:"md"|"sm"="md",touch=false) {
  return size==="sm" ? (touch?32:28) : (touch?44:32);
}
function useFocusRing(c:Colors) {
  const [focused,set]=useState(false);
  return {focused,events:{onFocus:(event:{currentTarget:unknown})=>set(showsFocusRing(Platform.OS,event.currentTarget)),onBlur:()=>set(false)},
    style:focused?{outlineColor:c.accent,outlineStyle:"solid" as const,outlineWidth:2,outlineOffset:1}:{outlineWidth:0}};
}
const fill={position:"absolute",left:0,right:0,top:0,bottom:0} as const;

/**
 * Paseo's button. `primary` is the one accent action on a surface, `secondary` the everyday filled button,
 * `outline` a low-key row action, `ghost` chrome such as Back, and `danger` the confirm inside a destructive dialog.
 * `active` marks a pressed toggle. `held` keeps the pressed look while the menu it opened is showing.
 * `grow` shares any remaining space. If the labels cannot fit, the row wraps at button boundaries.
 */
export type ButtonTone="primary"|"secondary"|"outline"|"ghost"|"danger";
export function Button({c,title,onPress,active=false,held=false,disabled=false,tone="secondary",icon,size="md",grow=false,iconOnly=false,label,testID}:{c:Colors;title:string;onPress:()=>void;
  active?:boolean;held?:boolean;disabled?:boolean;tone?:ButtonTone;icon?:string;size?:"md"|"sm";grow?:boolean;iconOnly?:boolean;label?:string;testID?:string}) {
  const {touch}=useFlowTheme(),ring=useFocusRing(c);
  const t=tokens(c), height=controlHeight(size,touch);
  const solid=tone==="primary"||tone==="danger";
  const background=tone==="primary"?c.accent:tone==="danger"?c.statusDanger:tone==="secondary"?t.raised:"transparent";
  const strong=tone==="primary"?c.accentForeground:tone==="danger"?t.dim?c.surface0:"#ffffff":c.foreground;
  return <Pressable {...ring.events} testID={testID} accessibilityRole="button" accessibilityLabel={label??title} accessibilityState={{disabled,selected:active}} disabled={disabled} onPress={onPress}
    style={state=>({flexDirection:"row",alignItems:"center",justifyContent:"center",gap:8,minHeight:height,minWidth:height,maxWidth:"100%",...ring.style,
      paddingHorizontal:iconOnly?0:size==="sm"?12:touch?24:16,borderRadius:9999,borderWidth:1,overflow:"hidden",
      borderColor:active&&!solid?c.accent:!solid&&(ring.focused||state.pressed)?t.focus:
        tone==="outline"||(!solid&&!disabled&&(state as Interaction).hovered)?t.outline:"transparent",backgroundColor:background,
      ...(grow?{flexGrow:1,flexShrink:1}:null),
      opacity:disabled?.5:state.pressed?.85:1})}>
    {state=>{
      const hovered=!disabled&&(held||!!(state as Interaction).hovered);
      // Paseo's accent is a deep green, too dark for text on the dark theme, so a pressed toggle shows it in the border and a wash.
      const ink=solid||active||(tone==="ghost"?hovered:true)?strong:c.foregroundMuted;
      return <>
        {(active&&!solid||hovered)&&<View style={[fill,{backgroundColor:active&&!solid?c.accent:c.foreground,opacity:active&&!solid?.16:.06}]}/>}
        {!!icon&&<Icon name={icon} size={size==="sm"?12:14} color={ink}/>}
        {!iconOnly&&<Text numberOfLines={grow?2:1} style={{textAlign:"center",color:ink,fontSize:size==="sm"?12:14,fontWeight:"500",flexShrink:1}}>{title}</Text>}
      </>;
    }}
  </Pressable>;
}
export function Row({children}:{children:ReactNode}){return <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>{children}</View>}
/** Growing actions fill each row, even when a larger font forces a line break. */
export const Group=Row;
export function Label({c,children,muted=false}:{c:Colors;children:ReactNode;muted?:boolean}){return <Text style={{color:muted?c.foregroundMuted:c.foreground,fontSize:muted?12:14,fontWeight:muted?"400":"500"}}>{children}</Text>}
// A pill tinted by `tone`: the text takes the color and the fill takes a faint wash of it.
export function Badge({tone,children,dot=false}:{tone:string;children:ReactNode;dot?:boolean}) {
  return <View style={{flexDirection:"row",alignItems:"center",gap:4,paddingHorizontal:8,paddingVertical:2,borderRadius:9999,overflow:"hidden"}}>
    <View style={[fill,{backgroundColor:tone,opacity:.16}]}/>
    {dot&&<View style={{width:6,height:6,borderRadius:9999,backgroundColor:tone}}/>}
    <Text numberOfLines={1} style={{color:tone,fontSize:12,lineHeight:20}}>{children}</Text>
  </View>;
}
/** Paseo's status pill: a neutral shell, the status mark in front and the words in muted text. */
export function StatusBadge({c,tone,children}:{c:Colors;tone:StatusTone;children:ReactNode}) {
  return <View style={{flexDirection:"row",alignItems:"center",gap:4,minHeight:22,paddingLeft:4,paddingRight:8,borderRadius:9999,borderWidth:1,borderColor:c.border,backgroundColor:tokens(c).raised}}>
    <StatusMark c={c} tone={tone}/>
    <Text numberOfLines={1} style={{color:c.foregroundMuted,fontSize:12,lineHeight:18}}>{children}</Text>
  </View>;
}
// The host Markdown renderer takes only a string. Let unbroken paths and digests wrap without editing the text.
export const deliveryTextStyle:ViewStyle = Platform.OS==="web"
  ? {minWidth:0,wordBreak:"break-word",overflowWrap:"anywhere"} as ViewStyle : {minWidth:0};
export function Card({c,children,style}:{c:Colors;children:ReactNode;style?:StyleProp<ViewStyle>}) {
  return <View style={[{gap:12,padding:16,borderRadius:8,borderWidth:1,borderColor:c.border,backgroundColor:c.surface1,overflow:"hidden"},style]}>{children}</View>;
}
export function Heading({c,children,size=14}:{c:Colors;children:ReactNode;size?:14|16}) {
  return <Text accessibilityRole="header" style={{color:c.foreground,fontSize:size,lineHeight:Math.round(size*1.45),fontWeight:"500"}}>{children}</Text>;
}
/** A section title with its actions on the same line, so a section never opens with a lone button. */
export function SectionHeader({c,title,detail,trailing}:{c:Colors;title:string;detail?:string;trailing?:ReactNode}) {
  const {touch}=useFlowTheme();
  return <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8,minHeight:controlHeight("sm",touch)}}>
    <Text accessibilityRole="header" style={{color:c.foreground,fontSize:14,fontWeight:"500"}}>{title}</Text>
    {!!detail&&<Text numberOfLines={1} style={{color:c.foregroundMuted,fontSize:12,flexShrink:1}}>{detail}</Text>}
    {!!trailing&&<View style={{marginLeft:"auto",flexDirection:"row",alignItems:"center",gap:8}}>{trailing}</View>}
  </View>;
}
/** Rows that belong together share one card, with a divider between rows. */
export function ListCard({c,children}:{c:Colors;children:ReactNode}) {
  const rows=Children.toArray(children);
  return <View style={{borderRadius:8,borderWidth:1,borderColor:c.border,backgroundColor:c.surface1,overflow:"hidden"}}>
    {rows.map((row,i)=><View key={isValidElement(row)&&row.key!=null?row.key:i} style={i?{borderTopWidth:1,borderColor:c.border}:undefined}>{row}</View>)}
  </View>;
}
export function ListRow({c,leading,title,detail,onPress,trailing,label}:{c:Colors;leading?:ReactNode;title:string;detail?:ReactNode;
  onPress?:()=>void;trailing?:ReactNode;label?:string}) {
  const t=tokens(c);
  return <View style={{flexDirection:"row",alignItems:"center"}}>
    <Pressable accessibilityRole={onPress?"button":undefined} accessibilityLabel={label??title} disabled={!onPress} onPress={onPress}
      style={state=>({flex:1,minWidth:0,flexDirection:"row",alignItems:"center",gap:12,minHeight:52,paddingVertical:12,paddingLeft:16,paddingRight:trailing?8:16,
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
  const height=controlHeight("md",useFlowTheme().touch);
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{expanded:open}} aria-expanded={open} onPress={onToggle}
    style={state=>({flexDirection:"row",alignItems:"center",gap:8,minHeight:height,paddingHorizontal:inset,
      backgroundColor:state.pressed||(state as Interaction).hovered?tokens(c).highlight:"transparent"})}>
    {state=><>
      <Text style={{flex:1,color:c.foreground,fontSize:14,lineHeight:20}}>{title}</Text>
      {!!detail&&<Text style={{color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{detail}</Text>}
      <Icon name={open?"ChevronDown":"ChevronRight"} size={14} color={(state as Interaction).hovered?c.foreground:c.foregroundMuted}/>
    </>}
  </Pressable>;
}
/** One choice out of a few, in Paseo's recessed track with a raised thumb. */
export function Segmented<K extends string>({c,items,value,onChange,size="md",grow=false,disabled=false}:{c:Colors;
  items:readonly {key:K;title:string;icon?:string;disabled?:boolean;minWidth?:number}[];value:K|null;onChange:(key:K)=>void;size?:"md"|"sm";grow?:boolean;disabled?:boolean}) {
  const t=tokens(c), height=controlHeight(size,useFlowTheme().touch), inset=2;
  return <View accessibilityRole="radiogroup" style={{flexDirection:"row",alignSelf:grow?"stretch":"flex-start",maxWidth:"100%",minHeight:height,padding:inset,gap:2,
    borderRadius:9999,backgroundColor:c.surface2,opacity:disabled?.5:1}}>
    {items.map(item=>{
      const selected=item.key===value, off=disabled||!!item.disabled;
      return <Pressable key={item.key} accessibilityRole="radio" accessibilityLabel={item.title} accessibilityState={{checked:selected,disabled:off}} aria-checked={selected} aria-disabled={off}
        disabled={off} onPress={()=>onChange(item.key)}
        style={state=>({flexDirection:"row",alignItems:"center",justifyContent:"center",gap:6,minWidth:item.minWidth??0,paddingHorizontal:item.minWidth?2:size==="sm"?8:12,
          borderRadius:9999,...(grow?{flexGrow:1,flexShrink:1,flexBasis:0}:{flexShrink:1}),
          backgroundColor:selected?t.dim?t.raised:c.surface0:(state as Interaction).hovered&&!off?t.highlight:"transparent",
          ...(selected&&!t.dim?{shadowColor:"#000",shadowOpacity:.1,shadowRadius:2,shadowOffset:{width:0,height:1}}:null),
          opacity:!disabled&&item.disabled?.5:1})}>
        {!!item.icon&&<Icon name={item.icon} size={14} color={selected?c.foreground:c.foregroundMuted}/>}
        <Text numberOfLines={1} style={{color:selected?c.foreground:c.foregroundMuted,fontSize:size==="sm"?12:14,fontWeight:"500",flexShrink:1}}>{item.title}</Text>
      </Pressable>;
    })}
  </View>;
}
/** An on/off setting: its words on the left, a switch on the right. */
export function ToggleRow({c,title,detail,value,onChange,disabled=false,icon,muted=false}:{c:Colors;title:string;detail?:string;value:boolean;onChange:(value:boolean)=>void;disabled?:boolean;icon?:string;muted?:boolean}) {
  const {touch}=useFlowTheme(), ring=useFocusRing(c);
  const width=touch?44:34,height=touch?26:20,thumb=height-4;
  return <View style={{flexDirection:"row",alignItems:"center",gap:icon?8:12,minHeight:Math.max(height,icon||muted?24:controlHeight("md",touch)),opacity:disabled?.5:1}}>
    {icon&&<Icon name={icon} size={16} color={c.foregroundMuted}/>}
    <View style={{flex:1,minWidth:0,gap:2}}>
      <Text style={{color:muted?c.foregroundMuted:c.foreground,fontSize:14,lineHeight:20,fontWeight:"400"}}>{title}</Text>
      {!!detail&&<Text style={{color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{detail}</Text>}
    </View>
    <Pressable {...ring.events} accessibilityRole="switch" accessibilityLabel={title} accessibilityState={{checked:value,disabled}} aria-checked={value} aria-disabled={disabled}
      disabled={disabled} onPress={()=>onChange(!value)} hitSlop={8}
      style={{width,height,padding:2,borderRadius:9999,backgroundColor:value?c.accent:tokens(c).raised,
        alignItems:value?"flex-end":"flex-start",justifyContent:"center",...ring.style}}>
      <View style={{width:thumb,height:thumb,borderRadius:9999,backgroundColor:value?c.accentForeground:"#ffffff"}}/>
    </Pressable>
  </View>;
}
/** The last row of a list the user adds to. */
export function AddRow({c,title,onPress,disabled=false}:{c:Colors;title:string;onPress:()=>void;disabled?:boolean}) {
  const height=controlHeight("md",useFlowTheme().touch);
  return <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress}
    style={state=>({flexDirection:"row",alignItems:"center",gap:8,minHeight:height,paddingHorizontal:14,borderRadius:8,
      borderWidth:1,borderStyle:"dashed",borderColor:c.border,opacity:disabled?.5:1,
      backgroundColor:!disabled&&(state.pressed||(state as Interaction).hovered)?tokens(c).highlight:"transparent"})}>
    <Icon name="Plus" size={14} color={c.foregroundMuted}/>
    <Text style={{color:c.foregroundMuted,fontSize:14}}>{title}</Text>
  </Pressable>;
}
export interface DialogAction { title:string; tone?:ButtonTone; disabled?:boolean; onPress:()=>void }
/**
 * Paseo's dialog, centered on a desktop and a sheet on a phone: a message over a row of buttons that share its width.
 * Closing it any other way, by Escape, the backdrop, or its close button, is `onClose`.
 */
export function Dialog({c,title,message,actions,busy=false,error,onClose}:{c:Colors;title:string;message:ReactNode;actions:readonly DialogAction[];
  busy?:boolean;error?:string;onClose:()=>void}) {
  const body=<>
    {typeof message==="string"?<Text style={{color:c.foreground,fontSize:14,lineHeight:21}}>{message}</Text>:message}
    {!!error&&<Text accessibilityRole="alert" selectable style={{color:c.statusDanger,fontSize:12,lineHeight:17}}>{error}</Text>}
    <Group>{actions.map(a=><Button key={a.title} c={c} title={a.title} tone={a.tone} grow disabled={busy||a.disabled} onPress={a.onPress}/>)}</Group>
  </>;
  const Shell=Modal as ModalComponent|undefined;
  if(Shell)return <Shell title={title} open onOpenChange={open=>{if(!open&&!busy)onClose();}}><Shell.Content>{body}</Shell.Content></Shell>;
  return <Card c={c}><Heading c={c}>{title}</Heading>{body}</Card>;
}
/** A dialog that asks before an action: 取消, then the action in red, or in the accent where nothing is lost. */
export function Confirm({c,title,message,action,busy=false,error,danger=true,onConfirm,onCancel}:{c:Colors;title:string;message:ReactNode;action:string;
  busy?:boolean;error?:string;danger?:boolean;onConfirm:()=>void;onCancel:()=>void}) {
  return <Dialog c={c} title={title} message={message} busy={busy} error={error} onClose={onCancel}
    actions={[{title:tr("取消"),onPress:onCancel},{title:action,tone:danger?"danger":"primary",onPress:onConfirm}]}/>;
}
/** Paseo's toast for an action that failed. A field's own validation stays under the field. */
export function useFailure() {
  const toast=useToast();
  return useCallback((cause:unknown)=>{toast.error(trText(cause instanceof Error?cause.message:String(cause)));},[toast]);
}
/**
 * Paseo's menu card, for a list that stays put, such as the @ list over the chat box. Menus that open from a button
 * use Popover, which draws the same card.
 */
/**
 * The top of a Flow opened from the library, a template and a run alike: 「返回库」 first, then the Flow's name and what
 * follows it, and the page's actions at the end of the same row.
 */
export function PageHeader({c,title,onBack,titleTrailing,actions}:{c:Colors;title:string;onBack:()=>void;titleTrailing?:ReactNode;actions?:ReactNode}) {
  return <View testID="flow-page-header" style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:8,rowGap:6,
    paddingVertical:8,paddingHorizontal:8,borderBottomWidth:1,borderColor:c.border}}>
    <Button c={c} tone="ghost" icon="ChevronLeft" title={tr("返回库")} onPress={onBack}/>
    <View style={{flexDirection:"row",alignItems:"center",flexGrow:1,flexShrink:1,flexBasis:170,minWidth:120,gap:4}}>
      <Text accessibilityRole="header" numberOfLines={1} style={{flexShrink:1,minWidth:0,color:c.foreground,fontWeight:"500",fontSize:16,lineHeight:22}}>{title}</Text>
      {titleTrailing}
    </View>
    {actions&&<View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8,marginLeft:"auto",maxWidth:"100%"}}>{actions}</View>}
  </View>;
}
export function Menu({c,children,label,style}:{c:Colors;children:ReactNode;label?:string;style?:StyleProp<ViewStyle>}) {
  const dim=tokens(c).dim;
  return <View accessibilityRole="menu" accessibilityLabel={label} style={[{paddingVertical:4,borderRadius:8,borderWidth:1,borderColor:tokens(c).outline,
    backgroundColor:c.surface1,shadowColor:"#000",shadowOpacity:dim?.2:.04,shadowRadius:dim?8:16,shadowOffset:{width:0,height:4},elevation:dim?8:4},style]}>{children}</View>;
}
/**
 * One item of a Menu or Popover, drawn by Paseo's menu row: an icon or avatar in front, a title with an optional line of
 * detail, and a note on the right. `selected` is the current choice and gets the check. `active` is the item the
 * keyboard is on, drawn as the mouse's hover.
 */
export function MenuItem({c,leading,title,detail,note,selected,active=false,disabled=false,destructive=false,touch,onPress,onHover,testID}:{c:Colors;leading?:ReactNode;title:string;
  detail?:ReactNode;note?:string;selected?:boolean;active?:boolean;disabled?:boolean;destructive?:boolean;touch?:boolean;onPress:()=>void;onHover?:()=>void;testID?:string}) {
  const density=useFlowTheme();
  return <MenuRow c={c} Icon={Icon} testID={testID} label={title} detail={detail} selected={selected} active={active} disabled={disabled} destructive={destructive} touch={touch??density.touch}
    onPress={onPress} onHoverIn={onHover} leading={typeof leading==="string"?<Icon name={leading} size={14} color={c.foregroundMuted}/>:leading}
    trailing={note?<View style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <Text numberOfLines={1} style={{color:c.foregroundMuted,fontSize:12,lineHeight:18}}>{note}</Text>
      {selected&&<Icon name="Check" size={16} color={c.foregroundMuted}/>}
    </View>:undefined}/>;
}
/**
 * Paseo's select-style trigger: the outline pill with a value and a chevron, which opens a Popover from `anchor`. It
 * fits its value unless its container stretches it, and then the chevron sits at the end. `center` keeps a short
 * value in the middle of a stretched pill instead. `style` places the trigger in its row.
 */
export function DropdownTrigger({c,title,label,leading,open,onPress,anchor,center=false,disabled=false,style,testID,compact=false}:{c:Colors;title:string;label?:string;compact?:boolean;
  leading?:ReactNode;open:boolean;onPress:()=>void;anchor:Ref<View>;center?:boolean;disabled?:boolean;style?:StyleProp<ViewStyle>;testID?:string}) {
  const {touch}=useFlowTheme(),ring=useFocusRing(c);
  return <View ref={anchor} collapsable={false} style={style}>
    <Pressable {...ring.events} testID={testID} accessibilityRole="button" accessibilityLabel={label??title} aria-expanded={open} aria-haspopup="menu" disabled={disabled} onPress={onPress}
      style={state=>({...ring.style,minHeight:controlHeight(compact?"sm":"md",touch),flexDirection:"row",alignItems:"center",justifyContent:center?"center":"flex-start",gap:compact?4:8,paddingHorizontal:compact?8:touch?24:16,
        borderRadius:9999,borderWidth:1,borderColor:ring.focused||open?tokens(c).focus:tokens(c).outline,backgroundColor:compact&&open?c.surface2:"transparent",opacity:disabled?.5:state.pressed?.85:1})}>
      {leading}
      <Text numberOfLines={1} style={{flexGrow:center?0:1,flexShrink:1,color:c.foreground,fontSize:compact?12:14,lineHeight:20,fontWeight:compact?"400":"500"}}>{title}</Text>
      <View style={{transform:[{translateY:1}]}}><Icon name={compact&&open?"ChevronUp":"ChevronDown"} size={14} color={c.foregroundMuted}/></View>
    </Pressable>
  </View>;
}
/** Who wrote a chat message, or whom the @ list names: an Agent's profile icon in its color, the flow, or everyone. */
export function ProfileAvatar({c,source,icon,color}:{c:Colors;source:"profile"|"flow"|"all";icon?:string;color?:string}) {
  return <Icon name={source==="flow"?"Route":source==="all"?"AtSign":profileIcon(icon)} size={16}
    color={source==="profile"&&color?color:c.foregroundMuted}/>;
}
// The tabs split the bar evenly: five tabs take a fifth each, four a quarter. A tab shows its `short` title only when the
// widest full title does not fit its share. Assistive tech always reads the full title.
export interface TabItem { key:string; title:string; short?:string; disabled?:boolean }
const tabInset=16;
export function Tabs({c,items,active,onSelect}:{c:Colors;items:readonly TabItem[];active:string|null;onSelect:(key:string)=>void}) {
  const {fontSize}=useFlowTheme();
  const [room,setRoom]=useState(0);
  const short=needsShortTabs(items.map(item=>item.title),fontSize.base??14,room);
  return <View accessibilityRole="tablist" onLayout={e=>{const next=e.nativeEvent.layout.width-tabInset*2;setRoom(old=>Math.abs(old-next)<1?old:next);}}
    style={{flexDirection:"row",paddingHorizontal:tabInset,minHeight:42,borderBottomWidth:1,borderColor:c.border}}>
    {items.map(item=>{
      const selected=item.key===active;
      return <Pressable key={item.key} accessibilityRole="tab" accessibilityLabel={item.title} accessibilityState={{selected,disabled:item.disabled}}
        disabled={item.disabled} onPress={()=>onSelect(item.key)}
        style={{flex:1,flexBasis:0,minWidth:0,minHeight:42,alignItems:"center",justifyContent:"center",paddingHorizontal:tabPadding,
          borderBottomWidth:2,marginBottom:-1,borderColor:selected?c.accent:"transparent",opacity:item.disabled?.5:1}}>
        {state=><Text numberOfLines={1} style={{maxWidth:"100%",fontSize:14,fontWeight:"500",textAlign:"center",
          color:selected||(state as Interaction).hovered?c.foreground:c.foregroundMuted}}>{short?item.short??item.title:item.title}</Text>}
      </Pressable>;
    })}
  </View>;
}
/**
 * The line under the task tabs that says what the page is about, the same height on every page: the selected node on
 * a node's pages, the whole run on the chat and the decisions. The page's own actions sit at its end.
 */
export function PaneBar({c,leading,title,detail,trailing,toggle,testID}:{c:Colors;leading?:ReactNode;title:string;detail?:string;
  trailing?:ReactNode;toggle?:{label:string;open:boolean;onPress:()=>void};testID?:string}) {
  const {touch}=useFlowTheme();
  const style:ViewStyle={flexDirection:"row",alignItems:"center",gap:8,minHeight:controlHeight("sm",touch)+16,paddingHorizontal:16};
  const body=(hovered:boolean)=><>
    {leading}
    <Text numberOfLines={1} style={{flexShrink:1,minWidth:0,color:c.foreground,fontSize:14,lineHeight:20,fontWeight:"500"}}>{title}</Text>
    {!!detail&&<Text numberOfLines={1} style={{flexShrink:2,minWidth:0,color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{detail}</Text>}
    <View style={{flex:1,minWidth:0}}/>
    {trailing}
    {toggle&&<View style={{flexDirection:"row",alignItems:"center",gap:4}}>
      <Text numberOfLines={1} style={{color:hovered?c.foreground:c.foregroundMuted,fontSize:12,lineHeight:17}}>{toggle.label}</Text>
      <Icon name={toggle.open?"ChevronDown":"ChevronRight"} size={14} color={hovered?c.foreground:c.foregroundMuted}/>
    </View>}
  </>;
  if(!toggle)return <View testID={testID} style={style}>{body(false)}</View>;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={toggle.label} accessibilityHint={title}
    accessibilityState={{expanded:toggle.open}} aria-expanded={toggle.open} onPress={toggle.onPress}
    style={state=>[style,{backgroundColor:state.pressed||(state as Interaction).hovered?tokens(c).highlight:"transparent"}]}>
    {state=>body(!!(state as Interaction).hovered)}
  </Pressable>;
}
/** The space between the blocks of a task page; a block's own lines sit closer, at 8. */
export const paneGap=16;
/**
 * A task page's scrolling body. Every page keeps the same inset, and on the desktop a classic scrollbar takes its room
 * from the right inset, so the text lines up with the header above whether or not the page scrolls.
 */
export const PaneScroll=forwardRef<ScrollView,ScrollViewProps&{gap?:number}>(function PaneScroll({gap=paneGap,style,contentContainerStyle,...props},ref) {
  const gutter=scrollbarGutter(Platform.OS);
  return <ScrollView ref={ref} keyboardShouldPersistTaps="handled" {...props}
    style={[{flex:1,minHeight:0},gutter?stableGutter:null,style]}
    contentContainerStyle={[{paddingVertical:16,paddingLeft:16,paddingRight:Math.max(4,16-gutter),gap},contentContainerStyle]}/>;
});
const stableGutter={scrollbarGutter:"stable"} as ViewStyle;
export type PhaseKey=ProgressKey;
export const phaseKey=progressKey;
export { phaseTones };
/** The color of what a node's session is doing while the node is at work, where it differs from 运行中. */
export function activityTone(c:Colors,activity:SessionActivity|undefined) {
  if(activity==="idle")return c.foregroundMuted;
  if(activity==="reply"||activity==="input")return c.statusWarning;
  if(activity==="error")return c.statusDanger;
}
export function phaseTone(c:Colors,state?:Execution,kind?:FlowNode["kind"]) {
  const session=activityTone(c,sessionActivity(state,kind));
  if(session)return session;
  const key=phaseKey(state,kind);
  if(key==="done")return c.statusSuccess;
  if(key==="blocked")return c.statusDanger;
  if(key==="waiting"&&kind!=="webhook")return c.statusWarning;
  return key==="waiting"?tokens(c).waiting:phaseTones(c)[key];
}
/** The Paseo mark for a node's state. A join waiting on other branches rests like a node that has not started. */
export function phaseStatus(key:PhaseKey):StatusTone {
  return key==="running"?"running":key==="waiting"?"needs_input":key==="blocked"?"failed":key==="done"?"success":"idle";
}
const activityStatus={running:"running",idle:"idle",reply:"needs_input",input:"needs_input",error:"failed"} as const satisfies Record<SessionActivity,StatusTone>;
/** The Paseo mark for a node. A node at work takes its session's mark, as Paseo shows the same session. */
export function nodeStatus(state?:Execution,kind?:FlowNode["kind"]):StatusTone {
  const activity=sessionActivity(state,kind);
  if(activity)return activityStatus[activity];
  return kind==="webhook"&&phaseKey(state,kind)==="waiting"?"running":phaseStatus(phaseKey(state,kind));
}
/** A run turns while it works, asks for you while a node waits on a decision, and settles once its path is done. */
export function runStatus(status:Run["status"],decisions=0,pendingArchive=0):StatusTone {
  if(status==="active")return decisions>0?"needs_input":"running";
  if(status==="closing")return "running";
  return status==="ready"||pendingArchive>0?"success":"idle";
}
type FieldSize="md"|"sm";
/**
 * Paseo's text field: a surface2 fill with no line at rest, a faint line under the pointer, and a firmer line inside the
 * accent ring while it has focus. `md` is 32 high and `sm` 28; a multiline field pads its text by 12 and starts at three
 * lines. `flush` is Paseo's borderless field, which only fills in while it has focus.
 */
export function fieldStyle(c:Colors,{size="md",multiline=false,hovered=false,focused=false,flush=false,touch=false,fontSize=size==="sm"?12:14}:
  {size?:FieldSize;multiline?:boolean;hovered?:boolean;focused?:boolean;flush?:boolean;touch?:boolean;fontSize?:number}):TextStyle {
  const text={fontSize,lineHeight:Math.round(fontSize*1.4)};
  if(flush)return {...text,color:c.foreground,borderRadius:8,borderWidth:0,outlineWidth:0,backgroundColor:focused?c.surface2:"transparent"};
  const t=tokens(c), md=size==="md", height=Math.max(controlHeight(size,touch),text.lineHeight+2), inset=md?12:8;
  return {...text,color:c.foreground,backgroundColor:c.surface2,borderWidth:1,borderRadius:md?8:6,paddingHorizontal:inset,
    paddingVertical:multiline?inset:(height-text.lineHeight-2)/2,minHeight:multiline?text.lineHeight*3+inset*2+2:height,
    borderColor:focused?t.focus:hovered?t.outline:"transparent",
    textAlignVertical:multiline?"top":"center",
    ...(focused?{outlineColor:c.accent,outlineStyle:"solid",outlineWidth:2,outlineOffset:1}:{outlineWidth:0})};
}
function useFieldState(onFocus?:TextInputProps["onFocus"],onBlur?:TextInputProps["onBlur"]) {
  const [focused,setFocused]=useState(false),[hovered,setHovered]=useState(false);
  return {focused,hovered,pointer:{onPointerEnter:()=>setHovered(true),onPointerLeave:()=>setHovered(false)},
    input:{onFocus:((event)=>{setFocused(true);onFocus?.(event);}) as NonNullable<TextInputProps["onFocus"]>,
    onBlur:((event)=>{setFocused(false);onBlur?.(event);}) as NonNullable<TextInputProps["onBlur"]>}};
}
/** A Paseo text field without a label, for search boxes and inline edits. `style` places it and `inputStyle` adjusts its text. */
export const Input=forwardRef<TextInput,Omit<TextInputProps,"style"|"placeholderTextColor">&{c:Colors;size?:FieldSize;flush?:boolean;
  style?:StyleProp<ViewStyle>;inputStyle?:StyleProp<TextStyle>}>(function Input({c,size="md",flush=false,style,inputStyle,onFocus,onBlur,...props},ref) {
  const state=useFieldState(onFocus,onBlur), {fontSize,touch}=useFlowTheme();
  return <View {...state.pointer} style={style}>
    <PaseoInput ref={ref} {...props} {...state.input} placeholderTextColor={c.foregroundMuted}
      style={[fieldStyle(c,{size,touch,fontSize:size==="sm"?fontSize.sm:fontSize.base,multiline:!!props.multiline,flush,focused:state.focused,hovered:state.hovered}),inputStyle]}/>
  </View>;
});
/** A labelled Paseo text field. `heading` labels it like a section, and `bare` leaves the label out where a tab or header above already names it. */
export function Field({c,title,value,onChange,multi=false,autoGrow=false,hint,heading=false,bare=false,maxLength,minHeight,lineHeight,trailing}:{c:Colors;title:string;value:string;onChange:(s:string)=>void;multi?:boolean;autoGrow?:boolean;hint?:string;heading?:boolean;bare?:boolean;maxLength?:number;minHeight?:number;lineHeight?:number;trailing?:ReactNode}) {
  const multiline=multi||autoGrow;
  const state=useFieldState(), {fontSize,touch}=useFlowTheme();
  const props:TextInputProps={accessibilityLabel:title,value,onChangeText:onChange,multiline,maxLength,placeholder:hint,placeholderTextColor:c.foregroundMuted,
    ...state.input,style:[fieldStyle(c,{multiline,touch,fontSize:fontSize.base,focused:state.focused,hovered:state.hovered}),minHeight!==undefined&&{minHeight}]};
  const label=heading?<Text accessibilityRole="header" style={{color:c.foreground,fontSize:14,lineHeight:20,fontWeight:"500"}}>{title}</Text>:
    <Text style={{color:c.foregroundMuted,fontSize:14,lineHeight:20}}>{title}</Text>;
  return <View style={{gap:8}}>
    {bare?null:trailing?<View style={{flexDirection:"row",alignItems:"center",gap:8}}><View style={{flex:1,minWidth:0}}>{label}</View>{trailing}</View>:label}
    <View {...state.pointer}>{autoGrow?<DescriptionInput {...props} lineHeight={lineHeight}/>:<PaseoInput {...props}/>}</View>
  </View>;
}
export function DescriptionInput({lineHeight=20,...props}:TextInputProps&{lineHeight?:number}) {
  const {fontSize}=useFlowTheme();
  const input=useRef<TextInput>(null), lastWidth=useRef(0);
  const [nativeHeight,setNativeHeight]=useState<number>();
  useLayoutEffect(()=>fitDescriptionInput(Platform.OS,input.current),[props.value,fontSize.base,lineHeight]);
  return <PaseoInput {...props} ref={input} multiline scrollEnabled={false}
    onLayout={event=>{
      const width=event.nativeEvent.layout.width;
      if(width!==lastWidth.current){lastWidth.current=width;fitDescriptionInput(Platform.OS,input.current);}
    }}
    onContentSizeChange={Platform.OS==="web"?undefined:event=>setNativeHeight(Math.ceil(event.nativeEvent.contentSize.height)+2)}
    style={[props.style,{fontSize:fontSize.base,lineHeight:Math.round(lineHeight*fontSize.base/14),flexShrink:0},nativeHeight!==undefined&&{height:nativeHeight}]}/>;
}
// Paseo's words where Flow means the same thing: "运行中" while work runs, "正在启动" while it starts.
const phaseLabels={pending:"未开始",running:"运行中",waiting:attentionLabels.reply,blocked:attentionLabels.blocked,done:"已完成"} as const;
export function nodeStatusLabel(state: Execution, kind: FlowNode["kind"]="agent") {
  const action=attentionKind(state,kind);
  if (action) return tr(attentionLabels[action]);
  const phase=progressKey(state,kind);
  if (phase==="joining") return tr("等待汇合");
  if (phase==="waiting" && kind==="webhook") return tr("等待事件");
  if (phase==="running" && state.launch!=="none") return tr("正在启动");
  const activity=sessionActivity(state,kind);
  if (activity) return tr(sessionLabels[activity]);
  return tr(phaseLabels[phase]);
}
export const webhookSourceNames = { github: "GitHub 事件", custom: "自定义" } as const;
export const runLabels={active:"运行中",ready:"待你结束",closing:"正在结束",closed:"已结束"} as const;
export function runStatusLabel(status:keyof typeof runLabels,pendingArchive=0) {
  return pendingArchive > 0 ? tr("{v} · {pendingArchive} 个会话待归档",{v:tr(runLabels[status]),pendingArchive}) : tr(runLabels[status]);
}
/** "12月3日 23:32", with the year once it is not this year's. */
export function shortTime(value:string|number) {
  const at=new Date(value), now=new Date();
  if(Number.isNaN(at.getTime()))return String(value);
  return shortDate(at,true,now);
}
export const key=()=>Math.random().toString(36).slice(2,10)+"-"+Date.now().toString(36);
