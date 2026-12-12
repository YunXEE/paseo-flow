import { useEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, View, type NativeSyntheticEvent, type TextInputKeyPressEventData } from "react-native";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { broadcastTarget } from "../shared/flow";
import { recipientLabel } from "./flow-chat-target";
import { Button, Label, Menu, MenuItem, ProfileAvatar, type Colors } from "./flow-ui";
import { tr } from "./i18n";

interface Props {
  c:Colors; draft:string; write:(value:string)=>void; target?:string; select:(id?:string)=>void;
  recipients:{id:string;name:string}[]; avatar:(id:string)=>ReactNode; closed:boolean; busy:boolean; send:()=>void;
}

/**
 * One box with the send button inside it, gray at rest and green while you type. An @ at the start pops up the
 * list of who can be addressed, floating over the chat just above the box: typing more filters it, the arrow keys
 * and Enter pick, or a click.
 * Picking writes the mention into the text and remembers which node it means, for nodes that share a name.
 */
export function ChatComposer({c,draft,write,target,select,recipients,avatar,closed,busy,send}:Props) {
  const [active,setActive]=useState(0);
  const list=useRef<ScrollView>(null),rows=useRef<{y:number;height:number}[]>([]),seen=useRef({top:0,height:0});
  const typed=draft.match(/^\s*[@＠]([^\s，,:：]*)$/u)?.[1];
  const options=typed===undefined?[]:[...(!typed||tr("全员").includes(typed)?[broadcastTarget]:[]),
    ...recipients.filter(n=>n.name.includes(typed)).map(n=>n.id)];
  useEffect(()=>setActive(0),[typed]);
  // Keep the item the arrow keys are on inside the list when it scrolls.
  useEffect(()=>{
    const row=rows.current[active],view=seen.current;
    if(!row||!view.height)return;
    if(row.y<view.top)list.current?.scrollTo({y:row.y,animated:false});
    else if(row.y+row.height>view.top+view.height)list.current?.scrollTo({y:row.y+row.height-view.height,animated:false});
  },[active]);
  // A node named on two lines is mentioned on one; the remembered target still routes it.
  const mention=(id:string)=>"@"+(id===broadcastTarget?tr("全员"):(recipients.find(n=>n.id===id)?.name??id).replace(/\s+/g," "));
  const blocked=busy||!draft.trim()||(closed&&!target&&!/^\s*[@＠]/u.test(draft));
  function choose(id:string) {
    select(id);
    write(mention(id)+" ");
  }
  function change(value:string) {
    if(target&&!value.trimStart().startsWith(mention(target)))select(undefined);
    write(value);
  }
  function key(event:NativeSyntheticEvent<TextInputKeyPressEventData>) {
    if(!options.length)return;
    const name=event.nativeEvent.key;
    if(name!=="ArrowDown"&&name!=="ArrowUp"&&name!=="Enter")return;
    event.preventDefault();
    if(name==="Enter")choose(options[Math.min(active,options.length-1)]);
    else setActive(index=>(index+(name==="ArrowDown"?1:options.length-1))%options.length);
  }
  return <View style={{gap:6,paddingTop:4}}>
    {closed&&<Label c={c} muted>{tr("Flow 已结束，仍可点名未归档的会话答问。")}</Label>}
    <View style={{zIndex:10}}>
      {options.length>0&&<Menu c={c} label={tr("@ 名单")} style={{position:"absolute",left:0,right:0,bottom:"100%",marginBottom:4,zIndex:10}}>
        <ScrollView ref={list} style={{maxHeight:266}} keyboardShouldPersistTaps="handled"
          onLayout={event=>{seen.current.height=event.nativeEvent.layout.height;}} scrollEventThrottle={16}
          onScroll={event=>{seen.current.top=event.nativeEvent.contentOffset.y;}}>
          {options.map((id,index)=><View key={id} onLayout={event=>{rows.current[index]=event.nativeEvent.layout;}}>{id===broadcastTarget?
            <MenuItem c={c} leading={<ProfileAvatar c={c} source="all"/>} title={tr("@全员")} note={tr("所有会话")} active={index===active}
              disabled={busy} onHover={()=>setActive(index)} onPress={()=>choose(id)}/>:
            <MenuItem c={c} leading={avatar(id)} title={recipientLabel(id,recipients).slice(1)} active={index===active}
              disabled={busy} onHover={()=>setActive(index)} onPress={()=>choose(id)}/>}</View>)}
        </ScrollView>
      </Menu>}
      {/* Paseo's composer: a surface1 card with a hairline border, its text in the content size. */}
      <View style={{gap:4,paddingTop:16,paddingHorizontal:16,paddingBottom:12,borderRadius:16,borderWidth:1,borderColor:c.border,backgroundColor:c.surface1}}>
        <TextInput accessibilityLabel={tr("群聊消息")} value={draft} onChangeText={change} onKeyPress={key} multiline maxLength={8000} editable={!busy}
          placeholder={closed?tr("@ 仍在的会话继续答问"):tr("发到群聊，或 @ 会话让它回复")} placeholderTextColor={c.foregroundMuted}
          style={{minHeight:21,maxHeight:160,padding:0,outlineWidth:0,color:c.foreground,fontSize:15,lineHeight:21,textAlignVertical:"top"}}/>
        <View style={{flexDirection:"row",justifyContent:"flex-end"}}>
          <Button c={c} tone="primary" iconOnly icon="ArrowUp" title={tr("发送消息")} disabled={blocked} onPress={send}/>
        </View>
      </View>
    </View>
  </View>;
}
