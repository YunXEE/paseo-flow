import { useQuery } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { monitorRpc } from "../shared/monitor";
import { Button, Label, Row, type Colors } from "./flow-ui";
const pct=(v:number|null)=>v===null?"采样中":Math.round(v)+"%";
const gib=(v:number)=>(v/1073741824).toFixed(1);
export function PulseCard({c,host,visible}:{c:Colors;host:string;visible:boolean}){
  const rpc=useRpc(monitorRpc);
  const q=useQuery({queryKey:["flow-host-pulse",host],queryFn:()=>rpc({}),enabled:visible,refetchInterval:visible?6000:false,retry:false});
  const s=q.data?.host;
  return <View style={{margin:14,padding:14,borderRadius:9,backgroundColor:c.surface1,gap:10}}>
    <Label c={c}>{s?.hostname||"主机性能"}</Label>
    {s&&<><Row><Label c={c}>CPU　{pct(s.cpu)}</Label><Label c={c}>内存　{gib(s.memoryUsed)} / {gib(s.memoryTotal)} GiB</Label></Row>
    {s.gpus.map(g=><Label key={g.name} c={c} muted>{g.name}　{pct(g.utilization)}{g.usedBytes!==null?"　"+gib(g.usedBytes)+" GiB":""}</Label>)}
    <Label c={c} muted>{s.processCount} 个进程　·　{q.data?.agents.length??0} 个活跃或待处理 Agent　·　{new Date(s.sampledAt).toLocaleTimeString()}</Label>
    {s.groups.slice().sort((a,b)=>b.memoryBytes-a.memoryBytes).slice(0,4).map(g=><Text key={g.id} style={{color:c.foregroundMuted,fontSize:12}}>{g.label}　{gib(g.memoryBytes)} GiB</Text>)}</>}
    {q.isLoading&&<Label c={c} muted>正在采集主机数据…</Label>}{q.error&&<Text style={{color:c.statusWarning}}>{q.error.message}</Text>}
    <Row><Button c={c} title="刷新采样" disabled={q.isFetching} onPress={()=>void q.refetch()}/></Row>
  </View>;
}
