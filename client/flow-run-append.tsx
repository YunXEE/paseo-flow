import { Text } from "./flow-theme";
import {useState} from "react";
import { View } from "react-native";
import {useQuery} from "@tanstack/react-query";
import {useRpc} from "@getpaseo/plugin/client";
import {appendRunNode, completedOutput, freeOutputs, nodeSchema, outputTargets, profilesRpc, runNodeHosts, validateNodeSettings, withOutputTargets, type FlowNode, type OutputPort, type Run} from "../shared/flow";
import { useFlowWorkspaces } from "./flow-workspaces";
import {createDraftNode, WorkFields} from "./flow-node-form";
import {WebhookFields} from "./flow-webhook-fields";
import {kindName, nodeKinds, outletName} from "./flow-surface";
import {Button, Field, Label, Row, Segmented, type Colors} from "./flow-ui";
import { tr, trText } from "./i18n";

interface Props {
  c:Colors; host:string; run:Run; source:FlowNode; port:OutputPort; busy:boolean;
  submit:(operation:()=>Promise<string>)=>void; cancel:()=>void;
}
export function RunAppendForm({c,host,run,source,port,busy,submit,cancel}:Props) {
  const append=useRpc(appendRunNode), getProfiles=useRpc(profilesRpc);
  const draft=(kind:FlowNode["kind"])=>createDraftNode(kind,{x:0,y:0});
  const [node,setNode]=useState<FlowNode>(()=>draft("agent"));
  const ws=useFlowWorkspaces(host,node.kind==="agent");
  const profiles=useQuery({queryKey:["flow-native-profiles",host],queryFn:()=>getProfiles({}),enabled:node.kind==="agent",staleTime:15000,retry:false});
  const attached=run.extensions?.some(e=>e.source===source.id&&e.port===port&&e.node===node.id);
  const available=freeOutputs(source).includes(port)||attached;
  // The graph as it will be once this node hangs off the chosen outlet.
  const attachedNodes=[...run.graph.nodes.map(n=>n.id===source.id?withOutputTargets(n,port,[...outputTargets(n,port),node.id]):n),node];
  function edit(fields:Partial<FlowNode>) {setNode(old=>({...old,...fields} as FlowNode));}
  function save() {
    submit(async()=>{
      if (!node.name.trim()) throw Error(tr("请填写节点名"));
      const checked=nodeSchema.parse(node);
      validateNodeSettings(checked,true);
      const result=await append({run:run.id,source:source.id,port,node:checked});
      return result.node;
    });
  }
  return <View style={{gap:8}} testID="flow-run-append-form">
    <Label c={c}>{tr("从「{name}」的「{v}」出口追加节点",{name:source.name,v:tr(outletName[port])})}</Label>
    <Segmented<FlowNode["kind"]> c={c} grow disabled={busy} value={node.kind} onChange={kind=>{if (kind!==node.kind) setNode(draft(kind));}}
      items={nodeKinds.map(kind=>({key:kind,title:kind==="agent"?tr("任务"):tr(kindName[kind])}))}/>
    <Field c={c} title={tr("节点名")} value={node.name} heading maxLength={100} onChange={name=>edit({name})}/>
    {node.kind==="agent"&&<WorkFields c={c} nodes={attachedNodes} node={node} hostId={host} hosts={runNodeHosts(run,node.id,host)} edit={edit} workspaces={ws.data??[]}
      profiles={{choices:profiles.data??[],loading:profiles.isFetching,error:trText(profiles.error?.message),refresh:()=>void profiles.refetch()}}/>}
    {node.kind==="agent"&&ws.error&&<Text style={{color:c.statusDanger}}>{trText(ws.error.message)}</Text>}
    {node.kind==="webhook"&&<WebhookFields c={c} node={node} edit={edit} nodes={attachedNodes}/>}
    {!available&&<Label c={c} muted>{tr("这个出口已在另一处接上节点。")}</Label>}
    {available&&completedOutput(run,source)===port&&<Label c={c} muted>{tr("本轮已走到这个出口，追加后会立即进入新节点。")}</Label>}
    <Row><Button c={c} tone="primary" title={tr("追加到本次运行")} disabled={busy||!available} onPress={save}/>
      <Button c={c} tone="ghost" title={tr("取消")} disabled={busy} onPress={cancel}/></Row>
  </View>;
}
