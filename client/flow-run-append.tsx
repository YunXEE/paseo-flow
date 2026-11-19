import {useState} from "react";
import {Text, View} from "react-native";
import {useQuery} from "@tanstack/react-query";
import {useRpc} from "@getpaseo/plugin/client";
import {appendRunNode, completedOutput, freeOutputs, nodeSchema, profilesRpc, validateNodeSettings, type FlowNode, type OutputPort, type Run} from "../shared/flow";
import { useFlowWorkspaces } from "./flow-workspaces";
import {createDraftNode, MetricFields, WorkFields} from "./flow-node-form";
import {WebhookFields} from "./flow-webhook-fields";
import {kindName, nodeKinds, outletName} from "./flow-surface";
import {Button, Field, Label, Row, type Colors} from "./flow-ui";

interface Props {
  c:Colors; host:string; run:Run; source:FlowNode; port:OutputPort; busy:boolean;
  submit:(operation:()=>Promise<string>)=>void; cancel:()=>void;
}
export function RunAppendForm({c,host,run,source,port,busy,submit,cancel}:Props) {
  const append=useRpc(appendRunNode), getProfiles=useRpc(profilesRpc);
  const workspace=source.kind==="agent"?source.workspaceId:run.workspaceId;
  const draft=(kind:FlowNode["kind"])=>createDraftNode(kind,{x:0,y:0},workspace);
  const [node,setNode]=useState<FlowNode>(()=>draft("agent"));
  const ws=useFlowWorkspaces(host,node.kind==="agent");
  const profiles=useQuery({queryKey:["flow-native-profiles",host],queryFn:()=>getProfiles({}),enabled:node.kind==="agent",staleTime:15000,retry:false});
  const attached=run.extensions?.some(e=>e.source===source.id&&e.port===port&&e.node===node.id);
  const available=freeOutputs(source).includes(port)||attached;
  function edit(fields:Partial<FlowNode>) {setNode(old=>({...old,...fields} as FlowNode));}
  function save() {
    submit(async()=>{
      if (!node.name.trim()) throw Error("请填写节点名");
      const checked=nodeSchema.parse(node);
      validateNodeSettings(checked,true);
      const result=await append({run:run.id,source:source.id,port,node:checked});
      return result.node;
    });
  }
  return <View style={{gap:10}} testID="flow-run-append-form">
    <Label c={c}>从「{source.name}」的「{outletName[port]}」出口追加节点</Label>
    <Row>{nodeKinds.map(kind=><Button key={kind} c={c} title={kind==="agent"?"任务":kindName[kind]}
      active={kind===node.kind} disabled={busy} onPress={()=>{if (kind!==node.kind) setNode(draft(kind));}}/>)}</Row>
    <Field c={c} title="节点名" value={node.name} heading maxLength={100} onChange={name=>edit({name})}/>
    {node.kind==="agent"&&<>
      <WorkFields c={c} node={node} edit={edit} workspaces={(ws.data??[]).filter(w=>w.project===run.graph.project)}
        profiles={{choices:profiles.data??[],loading:profiles.isFetching,error:profiles.error?.message,refresh:()=>void profiles.refetch()}}/>
      {ws.error&&<Text style={{color:c.statusDanger}}>{ws.error.message}</Text>}
      <Field c={c} title="节点 Skill（可选）" value={node.skill} onChange={skill=>edit({skill})}/>
    </>}
    {node.kind==="metric"&&<MetricFields c={c} rule={node.rule} update={rule=>edit({rule})}/>}
    {node.kind==="webhook"&&<WebhookFields c={c} node={node} edit={edit}/>}
    {!available&&<Label c={c} muted>这个出口已在另一处接上节点。</Label>}
    {available&&completedOutput(run,source)===port&&<Label c={c} muted>本轮已走到这个出口，追加后会立即进入新节点。</Label>}
    <Row><Button c={c} title="追加到本次运行" active disabled={busy||!available} onPress={save}/>
      <Button c={c} title="取消" disabled={busy} onPress={cancel}/></Row>
  </View>;
}
