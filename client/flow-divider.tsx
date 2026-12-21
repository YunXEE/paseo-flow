import { useEffect, useRef, useState } from "react";
import { Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { inspectorResizeInput } from "./web";
import type { Colors } from "./flow-ui";
import { tr } from "./i18n";

export function InspectorDivider({c,width,change,finish,style}:{c:Colors;width:number;change:(w:number)=>void;finish:()=>void;style?:StyleProp<ViewStyle>}) {
  const bar=useRef<View>(null),latest=useRef({width,change,finish}),start=useRef(0);
  latest.current={width,change,finish};
  const [focused,focus]=useState(false);
  useEffect(()=>inspectorResizeInput(Platform.OS,bar.current,()=>latest.current.width,w=>latest.current.change(w),()=>latest.current.finish()),[]);
  return <View ref={bar} testID="flow-inspector-divider" accessible accessibilityRole="adjustable" accessibilityLabel={tr("调整右栏宽度")}
    accessibilityValue={{now:Math.round(width)}} accessibilityActions={[{name:"increment"},{name:"decrement"}]}
    onAccessibilityAction={e=>{change(width+(e.nativeEvent.actionName==="increment"?24:-24));finish();}}
    onStartShouldSetResponder={()=>Platform.OS!=="web"} onResponderGrant={e=>{start.current=width+e.nativeEvent.pageX;}}
    onResponderMove={e=>change(start.current-e.nativeEvent.pageX)} onResponderRelease={finish} onResponderTerminate={finish}
    onFocus={()=>focus(true)} onBlur={()=>focus(false)} onPointerEnter={()=>focus(true)} onPointerLeave={()=>focus(false)}
    style={[{width:12,alignItems:"center",justifyContent:"center"},style]}>
    <View style={{width:3,height:48,borderRadius:2,backgroundColor:focused?c.accent:c.foregroundMuted,opacity:focused?1:.6}}/>
  </View>;
}
