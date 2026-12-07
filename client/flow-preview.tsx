import { createElement, useMemo } from "react";
import { Image, Platform, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import { HtmlFrame, Markdown } from "@getpaseo/plugin/client/ui";
import { artifactRpc, type Artifact } from "../shared/flow";
import { remoteArtifactRpc } from "../shared/flow-remote";
import { hostRpcSources } from "./host-rpc";
import { decodeArtifactText } from "./flow-artifact-text";
import { Label, type Colors } from "./flow-ui";

export function Preview({run,a,c,remote}:{run:string;a:Artifact;c:Colors;remote?:{hostId:string;workerRun:string}}) {
  const rpc=useRpc(artifactRpc);
  const q=useQuery({queryKey:["flow-preview",run,a.sha,remote],staleTime:Infinity,retry:false,queryFn:async()=>{
    const chunks:string[]=[];let offset=0;
    const read=remote?hostRpcSources.get(remote.hostId):undefined;
    if(remote&&!read)throw Error("请连接执行主机后查看预览");
    while(offset<a.bytes){const part=remote?await read!(remoteArtifactRpc,{run:remote.workerRun,sha:a.sha,offset}):await rpc({run,sha:a.sha,offset});
      if(part.next<=offset||part.total!==a.bytes)throw Error("预览内容不完整");chunks.push(part.chunk);offset=part.next;}
    return chunks.join("");
  }});
  const decoded=useMemo(()=>{
    if(!q.data||!a.mime.startsWith("text/"))return "";
    return decodeArtifactText(q.data);
  },[q.data,a.mime]);
  const html=useMemo(()=>{
    if(typeof HtmlFrame!=="undefined"||!decoded||a.mime!=="text/html"||Platform.OS!=="web")return "";
    const policy="default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'";
    return "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\""+policy+"\">"+decoded;
  },[decoded,a.mime]);
  return <View style={{padding:8,gap:5,backgroundColor:c.surface1}}>
    <Label c={c}>{a.name}　·　第 {a.visit} 次交付</Label>
    {q.isLoading&&<Label c={c} muted>正在读取预览…</Label>}{q.error&&<Text style={{color:c.statusDanger}}>{q.error.message}</Text>}
    {q.data&&(a.mime.startsWith("image/")?<Image accessibilityLabel={a.name} resizeMode="contain" source={{uri:"data:"+a.mime+";base64,"+q.data}} style={{width:"100%",height:320}}/>:
      a.mime==="text/markdown"?<Markdown>{decoded}</Markdown>:
      a.mime.startsWith("text/")&&a.mime!=="text/html"?<Text selectable style={{color:c.foreground,fontSize:13,lineHeight:21}}>{decoded}</Text>:
      a.mime==="text/html"&&HtmlFrame?<HtmlFrame key={a.sha} html={decoded} height={430} scrollEnabled testID="flow-html-preview"/>:
      html?createElement("iframe",{title:a.name,sandbox:"allow-scripts",referrerPolicy:"no-referrer",srcDoc:html,style:{border:0,width:"100%",height:430,backgroundColor:"white"}}):
      a.mime.startsWith("video/")&&Platform.OS==="web"?createElement("video",{controls:true,preload:"metadata",src:"data:"+a.mime+";base64,"+q.data,style:{width:"100%",maxHeight:430}}):
      <Label c={c} muted>此格式可在桌面或网页版预览。</Label>)}
  </View>;
}
