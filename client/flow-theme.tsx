import {createContext, useContext, useMemo, useSyncExternalStore, type ReactNode} from "react";
import {Platform, StyleSheet, Text as NativeText, type TextProps} from "react-native";
import type {PluginTheme} from "@getpaseo/plugin";
import {watchMedia} from "./web";

type Sizes=NonNullable<PluginTheme["fontSize"]>;
const defaultSizes:Sizes={sm:12,base:14,lg:16,xl:18,"2xl":20,"3xl":22,"4xl":26,content:15,code:12};
const defaults={fontSize:defaultSizes,touch:Platform.OS!=="web"};
const Appearance=createContext(defaults);
export const useFlowTheme=()=>useContext(Appearance);

// A long timeline can mount many receipts. They share a single media subscription.
const listeners=new Set<()=>void>();
let stop:undefined|(()=>void);
let coarse=defaults.touch;
const readTouch=()=>coarse;
function subscribeTouch(fn:()=>void){
  listeners.add(fn);
  if(listeners.size===1) stop=watchMedia(Platform.OS,"(hover: none) and (pointer: coarse)",touch=>{
    if(coarse===touch)return;
    coarse=touch;
    for(const notify of listeners)notify();
  });
  return ()=>{listeners.delete(fn);if(!listeners.size){stop?.();stop=undefined;}};
}
export const useTouch=()=>useSyncExternalStore(subscribeTouch,readTouch,()=>defaults.touch);

/** The host has already scaled each font. Pointer density is independent of panel width. */
export function FlowTheme({theme,children}:{theme:PluginTheme;children:ReactNode}) {
  const touch=useTouch();
  const value=useMemo(()=>({fontSize:theme.fontSize??defaultSizes,touch}),[theme.fontSize,touch]);
  return <Appearance.Provider value={value}>{children}</Appearance.Provider>;
}

const sizesByBase:Record<number,keyof Sizes>={12:"sm",14:"base",15:"content",16:"lg",18:"xl",20:"2xl",22:"3xl",26:"4xl"};
/** Map design sizes to host tokens. Leave inherited text, zoom geometry and explicit user sizes alone. */
export function Text({style,...props}:TextProps) {
  const {fontSize}=useFlowTheme();
  const source=StyleSheet.flatten(style);
  const base=source?.fontSize;
  const key=base && (source.fontFamily && /mono|menlo|consolas/i.test(source.fontFamily)?"code":sizesByBase[base]);
  if (!base || !key) return <NativeText {...props} style={style}/>;
  const size=fontSize[key]??base;
  const lineHeight=key==="code"?Math.round(size*1.5):
    source.lineHeight?Math.round(source.lineHeight*size/base):undefined;
  return <NativeText {...props} style={[style,{fontSize:size,...(lineHeight&&{lineHeight})}]}/>;
}
