import { Pressable, Text, TextInput, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { ReactNode } from "react";

export type Colors=PluginTheme["colors"];
export type WorkspaceChoice={id:string; project:string; projectName:string; name:string};
export function Button({c,title,onPress,active=false,disabled=false}:{c:Colors;title:string;onPress:()=>void;active?:boolean;disabled?:boolean}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress}
    style={({pressed})=>({paddingHorizontal:11,paddingVertical:7,borderRadius:6,borderWidth:1,borderColor:active?c.accent:c.border,
      backgroundColor:active?c.surface2:c.surface1,opacity:disabled?.45:pressed?.75:1})}><Text style={{color:active?c.accent:c.foreground,fontSize:12,fontWeight:active?"600":"400"}}>{title}</Text></Pressable>;
}
export function Row({children}:{children:ReactNode}){return <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:6}}>{children}</View>}
export function Label({c,children,muted=false}:{c:Colors;children:ReactNode;muted?:boolean}){return <Text style={{color:muted?c.foregroundMuted:c.foreground,fontSize:muted?12:14,fontWeight:muted?"400":"600"}}>{children}</Text>}
export function Field({c,title,value,onChange,multi=false,hint,heading=false,maxLength}:{c:Colors;title:string;value:string;onChange:(s:string)=>void;multi?:boolean;hint?:string;heading?:boolean;maxLength?:number}) {
  return <View style={{gap:6}}><Label c={c} muted={!heading}>{title}</Label><TextInput accessibilityLabel={title}
    value={value} onChangeText={onChange} multiline={multi} maxLength={maxLength} placeholder={hint} placeholderTextColor={c.foregroundMuted}
    style={{backgroundColor:c.surface0,borderWidth:1,borderColor:c.border,borderRadius:6,padding:8,color:c.foreground,fontSize:13,minHeight:multi?70:34,textAlignVertical:multi?"top":"center"}}/></View>;
}
export const phaseLabels={pending:"未开始",running:"进行中",blocked:"阻断",done:"已完成"} as const;
export const runLabels={active:"进行中",ready:"待你结束",closing:"正在归档",closed:"已归档"} as const;
export const key=()=>Math.random().toString(36).slice(2,10)+"-"+Date.now().toString(36);
