import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useEffect, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { tokens, type Colors } from "./flow-ui";
import { showsFocusRing } from "./web";

export function InfoHint({c,text,label=text,hint,end,clearance=0}:{
  c:Colors;text:string;label?:string;hint?:string;end?:boolean;clearance?:number;
}){
  const [show,setShow]=useState<"hover"|"focus"|"tap"|null>(null);
  useEffect(()=>{
    if(show!=="tap")return;
    const timer=setTimeout(()=>setShow(null),text.length>24?10000:3000);
    return ()=>clearTimeout(timer);
  },[show,text]);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint??text}
      aria-expanded={!!show} hitSlop={4} onHoverIn={()=>setShow("hover")} onHoverOut={()=>setShow(null)}
      onFocus={e=>{if(showsFocusRing(Platform.OS,e.currentTarget))setShow("focus");}} onBlur={()=>setShow(null)}
      onPress={()=>setShow(current=>current==="hover"?current:current==="tap"?null:"tap")}
      style={{width:20,height:20,alignItems:"center",justifyContent:"center"}}>
      <Icon name="Info" size={16} color={c.foregroundMuted}/>
    </Pressable>
    {show&&<View pointerEvents="none" style={{position:"absolute",bottom:"100%",marginBottom:4+clearance,...(end?{right:0}:{left:0}),maxWidth:"100%",
      borderRadius:6,paddingHorizontal:8,paddingVertical:4,borderWidth:1,borderColor:tokens(c).outline,backgroundColor:c.surface1}}>
      <Text style={{fontSize:12,lineHeight:17,color:c.foreground}}>{text}</Text>
    </View>}
  </>;
}
