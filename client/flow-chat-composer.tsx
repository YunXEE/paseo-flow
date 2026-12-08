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
  const [picking,setPicking]=useState(false);
  const typed=draft.match(/^\s*[@＠]([^\s，,:：]*)$/u)?.[1];
  const options=typed===undefined || picking ? recipients : recipients.filter(n=>n.name.includes(typed));
  function choose(id?:string) {
    select(id);
    if(typed!==undefined)write("");
    setPicking(false);
  }
  return <View style={{gap:8,paddingTop:4}}>
    <Row><Button c={c} title={target?recipientLabel(target,recipients):"@ 选择收件人"} tone={target||picking?"default":"ghost"} disabled={busy} active={!!target||picking}
      onPress={()=>setPicking(!picking)}/>
      {target&&<Button c={c} title="取消点名" disabled={busy} onPress={()=>choose()}/>}</Row>
    {(picking||typed!==undefined)&&<Row>
      {(picking||!typed||"全员".includes(typed))&&<Button c={c} title="@全员" disabled={busy||!recipients.length} onPress={()=>choose(broadcastTarget)}/>}
      {options.map(n=><Button key={n.id} c={c} title={recipientLabel(n.id,recipients)} disabled={busy} onPress={()=>choose(n.id)}/>)}
    </Row>}
    <Field c={c} title="群聊消息" hint={closed?"@ 仍在的会话继续答问":"发到群聊，或 @ 会话让它回复"} value={draft} onChange={write} multi maxLength={8000}/>
    {closed&&<Label c={c} muted>Flow 已结束，仍可点名未归档的会话答问。</Label>}
    <Row><Button c={c} title="发送消息" tone="primary" icon="Send" disabled={busy||!draft.trim()||(closed&&!target&&!/^\s*[@＠]/u.test(draft))} onPress={send}/>
      {close&&<Button c={c} title="手动结束 Flow" tone="ghost" onPress={close}/>}</Row>
  </View>;
}
