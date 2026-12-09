import { useState } from "react";
import { View } from "react-native";
import { broadcastTarget } from "../shared/flow";
import { recipientLabel } from "./flow-chat-target";
import { Button, Field, Label, Row, type Colors } from "./flow-ui";

interface Props {
  c:Colors; draft:string; write:(value:string)=>void; target?:string; select:(id?:string)=>void;
  recipients:{id:string;name:string}[]; closed:boolean; busy:boolean; send:()=>void; close?:()=>void;
}

export function ChatComposer({c,draft,write,target,select,recipients,closed,busy,send,close}:Props) {
  const [picking,setPicking]=useState(false), [width,setWidth]=useState(0);
  const narrow=width>0&&width<420;
  const typed=draft.match(/^\s*[@＠]([^\s，,:：]*)$/u)?.[1];
  const options=typed===undefined || picking ? recipients : recipients.filter(n=>n.name.includes(typed));
  function choose(id?:string) {
    select(id);
    if(typed!==undefined)write("");
    setPicking(false);
  }
  // The message comes first. Under it, who it goes to sits on the left and sending on the right.
  return <View style={{gap:8,paddingTop:4}} onLayout={event=>setWidth(event.nativeEvent.layout.width)}>
    <Field c={c} title="群聊消息" hint={closed?"@ 仍在的会话继续答问":"发到群聊，或 @ 会话让它回复"} value={draft} onChange={write} multi maxLength={8000}/>
    {closed&&<Label c={c} muted>Flow 已结束，仍可点名未归档的会话答问。</Label>}
    <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>
      <Button c={c} title={target?recipientLabel(target,recipients):"@ 选择收件人"} tone="outline" disabled={busy} active={!!target||picking}
        icon={narrow&&!target?"AtSign":undefined} iconOnly={narrow&&!target} onPress={()=>setPicking(!picking)}/>
      {target&&<Button c={c} title="取消点名" tone="ghost" icon="X" iconOnly disabled={busy} onPress={()=>choose()}/>}
      <View style={{marginLeft:"auto",flexDirection:"row",alignItems:"center",gap:8}}>
        {close&&<Button c={c} title="手动结束 Flow" tone="ghost" onPress={close}/>}
        <Button c={c} title="发送消息" tone="primary" icon="Send" disabled={busy||!draft.trim()||(closed&&!target&&!/^\s*[@＠]/u.test(draft))} onPress={send}/>
      </View>
    </View>
    {(picking||typed!==undefined)&&<Row>
      {(picking||!typed||"全员".includes(typed))&&<Button c={c} size="sm" tone="outline" title="@全员" disabled={busy||!recipients.length} onPress={()=>choose(broadcastTarget)}/>}
      {options.map(n=><Button key={n.id} c={c} size="sm" tone="outline" title={recipientLabel(n.id,recipients)} disabled={busy} onPress={()=>choose(n.id)}/>)}
    </Row>}
  </View>;
}
