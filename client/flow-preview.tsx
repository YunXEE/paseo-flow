import { createElement, useMemo, useState } from "react";
import { Image, Platform, Text, View } from "react-native";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { HtmlFrame, Markdown } from "@getpaseo/plugin/client/ui";
import { artifactRpc, type Artifact } from "../shared/flow";
import { formatBytes } from "../shared/changes";
import { remoteArtifactRpc } from "../shared/flow-remote";
import { hostRpcSources } from "./host-rpc";
import { useHostRpc } from "./owner-rpc";
import { decodeArtifactText, emptyText, nextText, type TextCursor } from "./flow-artifact-text";
import { Button, Label, type Colors } from "./flow-ui";
import { tr, trText } from "./i18n";

type Remote = { hostId: string; workerRun: string };
type Read = (offset: number) => Promise<{ chunk: string; next: number }>;
type PartProps = { a: Artifact; c: Colors; read: Read; queryKey: readonly unknown[] };
// Images, pages and videos need the whole file. Larger ones load when the user asks.
const autoPreviewBytes = 4 * 1024 * 1024;

// `owner` is the host that ran the node, in a run shared by several hosts. Its previews stay on that host.
export function Preview({run,a,c,remote,owner}:{run:string;a:Artifact;c:Colors;remote?:Remote;owner?:string}) {
  const rpc=useHostRpc(artifactRpc,owner);
  // Each call reads one piece of up to 192 KiB.
  const read:Read=async offset=>{
    const peer=remote?hostRpcSources.get(remote.hostId):undefined;
    if(remote&&!peer)throw Error(tr("请连接执行主机后查看预览"));
    const part=remote?await peer!(remoteArtifactRpc,{run:remote.workerRun,sha:a.sha,offset}):await rpc({run,sha:a.sha,offset});
    if(part.next<=offset||part.total!==a.bytes)throw Error(tr("预览内容不完整"));
    return part;
  };
  const queryKey=["flow-preview",run,a.sha,remote,owner];
  const paged=a.mime.startsWith("text/")&&a.mime!=="text/html";
  return <View style={{padding:8,gap:5,backgroundColor:c.surface1}}>
    <Label c={c}>{tr("{name}　·　第 {visit} 次交付",{name:a.name,visit:a.visit})}</Label>
    {paged?<TextPreview key={a.sha} a={a} c={c} read={read} queryKey={queryKey}/>:<FilePreview key={a.sha} a={a} c={c} read={read} queryKey={queryKey}/>}
  </View>;
}

// Plain text and Markdown show the first piece at once, then more on request.
function TextPreview({a,c,read,queryKey}:PartProps) {
  const q=useInfiniteQuery({queryKey:[...queryKey,"pages"],staleTime:Infinity,retry:false,
    initialPageParam:{offset:0,cursor:emptyText} as {offset:number;cursor:TextCursor},
    queryFn:async({pageParam})=>{
      if(pageParam.offset>=a.bytes)return {text:"",next:a.bytes,cursor:pageParam.cursor};
      const part=await read(pageParam.offset);
      const piece=nextText(pageParam.cursor,part.chunk,part.next>=a.bytes);
      return {text:piece.text,next:part.next,cursor:piece.cursor};
    },
    getNextPageParam:last=>last.next<a.bytes?{offset:last.next,cursor:last.cursor}:undefined});
  const pages=q.data?.pages??[];
  const markdown=useMemo(()=>a.mime==="text/markdown"?pages.map(page=>page.text).join(""):"",[q.data,a.mime]);
  const shown=pages.at(-1)?.next??0;
  return <>
    {q.isLoading&&<Label c={c} muted>{tr("正在读取预览…")}</Label>}
    {q.error&&<Text style={{color:c.statusDanger}}>{trText(q.error.message)}</Text>}
    {a.mime==="text/markdown"?!!markdown&&<Markdown>{markdown}</Markdown>:
      pages.map((page,i)=>!!page.text&&<Text key={i} selectable style={{color:c.foreground,fontSize:13,lineHeight:21}}>{page.text}</Text>)}
    {q.hasNextPage&&<View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:8,rowGap:6}}>
      <Text style={{flexGrow:1,flexShrink:1,flexBasis:160,minWidth:0,color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{tr("已显示 {v}，共 {v2}",{v:formatBytes(shown),v2:formatBytes(a.bytes)})}</Text>
      <Button c={c} size="sm" tone="outline" icon="ChevronDown" title={q.isFetchingNextPage?tr("正在读取…"):tr("继续显示")} disabled={q.isFetchingNextPage} onPress={()=>void q.fetchNextPage()}/></View>}
  </>;
}

function FilePreview({a,c,read,queryKey}:PartProps) {
  const cache=useQueryClient();
  const viewable=a.mime.startsWith("image/")||(a.mime==="text/html"&&(typeof HtmlFrame!=="undefined"||Platform.OS==="web"))||
    (a.mime.startsWith("video/")&&Platform.OS==="web");
  const [requested,request]=useState(()=>a.bytes<=autoPreviewBytes||cache.getQueryData(queryKey)!==undefined);
  const [loaded,setLoaded]=useState(0);
  const q=useQuery({queryKey,enabled:viewable&&requested,staleTime:Infinity,retry:false,queryFn:async({signal})=>{
    const chunks:string[]=[];let offset=0;
    while(offset<a.bytes){
      // Closing the preview stops a long read.
      if(signal.aborted)throw Error(tr("已停止读取预览"));
      const part=await read(offset);chunks.push(part.chunk);offset=part.next;setLoaded(offset);
    }
    return chunks.join("");
  }});
  const decoded=useMemo(()=>q.data&&a.mime==="text/html"?decodeArtifactText(q.data):"",[q.data,a.mime]);
  const html=useMemo(()=>{
    if(typeof HtmlFrame!=="undefined"||!decoded||Platform.OS!=="web")return "";
    const policy="default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'";
    return '<!doctype html><meta http-equiv="Content-Security-Policy" content="'+policy+'">'+decoded;
  },[decoded]);
  if(!viewable)return <Label c={c} muted>{tr("此格式可在桌面或网页版预览。")}</Label>;
  if(!requested)return <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:8,rowGap:6}}>
      <Text style={{flexGrow:1,flexShrink:1,flexBasis:160,minWidth:0,color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{tr("文件较大（{v}），完整预览需要先读取整个文件。",{v:formatBytes(a.bytes)})}</Text>
      <Button c={c} size="sm" tone="outline" icon="Eye" title={tr("读取完整预览")} onPress={()=>request(true)}/></View>;
  return <>
    {q.isLoading&&<Label c={c} muted>{a.bytes>autoPreviewBytes?tr("正在读取预览… {v} / {v2}",{v:formatBytes(loaded),v2:formatBytes(a.bytes)}):tr("正在读取预览…")}</Label>}
    {q.error&&<Text style={{color:c.statusDanger}}>{trText(q.error.message)}</Text>}
    {q.data?(a.mime.startsWith("image/")?<Image accessibilityLabel={a.name} resizeMode="contain" source={{uri:"data:"+a.mime+";base64,"+q.data}} style={{width:"100%",height:320}}/>:
      a.mime==="text/html"?(typeof HtmlFrame!=="undefined"?<HtmlFrame key={a.sha} html={decoded} height={430} scrollEnabled testID="flow-html-preview"/>:
        html?createElement("iframe",{title:a.name,sandbox:"allow-scripts",referrerPolicy:"no-referrer",srcDoc:html,style:{border:0,width:"100%",height:430,backgroundColor:"white"}}):null):
      createElement("video",{controls:true,preload:"metadata",src:"data:"+a.mime+";base64,"+q.data,style:{width:"100%",maxHeight:430}})):null}
  </>;
}
