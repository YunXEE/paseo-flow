import { createElement, useMemo } from "react";
import { Image, Platform, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import { artifactRpc, type Artifact } from "../shared/flow";
import { Label, type Colors } from "./flow-ui";

export function Preview({run,a,c}:{run:string;a:Artifact;c:Colors}) {
  const rpc=useRpc(artifactRpc);
  const q=useQuery({queryKey:["flow-preview",run,a.sha],staleTime:Infinity,retry:false,queryFn:async()=>{
    const chunks:string[]=[];let offset=0;
    while(offset<a.bytes){const part=await rpc({run,sha:a.sha,offset});
      if(part.next<=offset||part.total!==a.bytes)throw Error("预览内容不完整");chunks.push(part.chunk);offset=part.next;}
    return chunks.join("");
  }});
  const html=useMemo(()=>{
    if(!q.data||a.mime!=="text/html"||Platform.OS!=="web")return "";
    const decoded=new TextDecoder().decode(Uint8Array.from(atob(q.data),ch=>ch.charCodeAt(0)));
    const policy="default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'";
    return "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\""+policy+"\">"+decoded;
  },[q.data,a.mime]);
  return <View style={{padding:8,gap:5,backgroundColor:c.surface1}}>
    <Label c={c}>{a.name}　·　第 {a.visit} 次交付</Label>
    {q.isLoading&&<Label c={c} muted>正在读取预览…</Label>}{q.error&&<Text style={{color:c.statusDanger}}>{q.error.message}</Text>}
    {q.data&&(a.mime.startsWith("image/")?<Image accessibilityLabel={a.name} resizeMode="contain" source={{uri:"data:"+a.mime+";base64,"+q.data}} style={{width:"100%",height:320}}/>:
      html?createElement("iframe",{title:a.name,sandbox:"allow-scripts",referrerPolicy:"no-referrer",srcDoc:html,style:{border:0,width:"100%",height:430,backgroundColor:"white"}}):
      <Label c={c} muted>此 HTML 预览可在桌面或网页版查看。</Label>)}
  </View>;
}
