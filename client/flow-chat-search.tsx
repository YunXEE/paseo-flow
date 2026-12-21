import { Text } from "./flow-theme";
import {useMemo, useState} from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import type {Message} from "../shared/flow";
import {shownAuthor, shownText} from "./flow-history";
import {findChatReference} from "./flow-chat-scroll";
import {Button, Dialog, Input, Label, Row, type Colors, type Interaction} from "./flow-ui";
import {tr} from "./i18n";

type Props = {
  c:Colors; messages:readonly Message[]; recent:string[];
  select:(seq:number,query:string)=>void; close:()=>void;
};

function results(messages:readonly Message[], query:string) {
  if (!query) return [];
  if (/^#?\d+$/.test(query)) {
    const found=findChatReference(messages,query);
    if (found.index!==undefined) return [{m:messages[found.index],snippet:shownText(messages[found.index])}];
    if (query.startsWith("#")) return [];
  }
  const needle=query.toLowerCase(), rows=[];
  for (let i=messages.length-1;i>=0;i--) {
    const m=messages[i], body=shownText(m), column=body.toLowerCase().indexOf(needle);
    if (column<0&&!shownAuthor(m.by).toLowerCase().includes(needle)) continue;
    const start=Math.max(column-32,0);
    const snippet=(start?"…":"")+body.slice(start,start+180)+(body.length>start+180?"…":"");
    rows.push({m,snippet});
  }
  return rows;
}

export function ChatSearch({c,messages,recent,select,close}:Props) {
  const [text,change]=useState(""), [limit,setLimit]=useState(20);
  const query=text.trim(), {height}=useWindowDimensions();
  const matches=useMemo(()=>results(messages,query),[messages,query]);
  const set=(s:string)=>{change(s);setLimit(20);};
  const jump=(m:Message)=>select(m.seq,query);
  return <Dialog c={c} title={tr("搜索群聊")} onClose={close}
    actions={[{title:tr("返回群聊"),tone:"outline",onPress:close}]}
    message={<View style={{gap:12}}>
      <Input c={c} accessibilityLabel={tr("搜索群聊")} placeholder={tr("关键词或消息序号 #123")}
        returnKeyType="search" value={text} onChangeText={set} autoFocus maxLength={256}
        onSubmitEditing={()=>{if(matches.length)jump(matches[0].m);}}/>
      {!!recent.length&&<Row>{recent.map(q=><Button key={q} c={c} size="sm" tone="outline" title={q} onPress={()=>set(q)}/>)}</Row>}
      {!!query&&!matches.length&&<Label c={c} muted>{tr("没有匹配的消息")}</Label>}
      {!!matches.length&&<ScrollView keyboardShouldPersistTaps="handled" style={{maxHeight:Math.max(132,height*0.44)}} contentContainerStyle={{gap:8}}>
        {matches.slice(0,limit).map(({m,snippet})=><Pressable key={m.seq} accessibilityRole="button"
          accessibilityLabel={tr("定位到消息 #{seq}",{seq:m.seq})} onPress={()=>jump(m)}
          style={state=>({padding:12,gap:4,borderWidth:1,borderRadius:8,borderColor:c.border,
            backgroundColor:state.pressed||(state as Interaction).hovered?c.surface2:c.surface1})}>
          <Label c={c} muted>#{m.seq} · {shownAuthor(m.by)}</Label>
          <Text numberOfLines={3} style={{fontSize:14,color:c.foreground}}>{snippet}</Text>
        </Pressable>)}
        {limit<matches.length&&<Button c={c} tone="ghost" size="sm" title={tr("继续显示")} onPress={()=>setLimit(count=>count+20)}/>}
      </ScrollView>}
    </View>}/>;
}
