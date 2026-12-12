import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { getPaseoClient, useHosts } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { catalogRpc, profilesRpc, relaySource, upstreamAgents, type FlowNode, type ProfileChoice, type WorkNode } from "../shared/flow";
import { Button, DropdownTrigger, Field, Label, MenuItem, SectionHeader, Segmented, ToggleRow, key, type Colors, type WorkspaceChoice } from "./flow-ui";
import { MenuLabel, Popover } from "./popover";
import { Deliverables } from "./flow-deliverables";
import { GuidanceFields, type GuidanceGroup } from "./flow-guidance-fields";
import type { Point } from "./flow-geometry";
import { hostRpcSources } from "./host-rpc";

export function createDraftNode(kind:FlowNode["kind"],position:Point):FlowNode {
  const base={id:key(),...position};
  if(kind==="agent")return {...base,kind,name:"新节点",workspaceId:"",profileId:"",deliverables:[],prompt:"",skill:"",join:"any",next:[]};
  const decision={...base,yes:null,no:null};
  if(kind==="human")return {...decision,kind,name:"我认为 OK？"};
  return {...decision,kind,name:"PR 合并？",event:"either",pullRequest:{autoMerge:false}};
}

export interface ProfileList {
  choices:ProfileChoice[]; loading:boolean; error?:string; refresh:()=>void;
}
/** A form field's select: the shared dropdown trigger across the field, and its choices in a menu as wide as the field. */
function Select({c,label,value,open,setOpen,children}:{c:Colors;label:string;value:string;open:boolean;setOpen:(open:boolean)=>void;children:ReactNode}) {
  const anchor=useRef<View>(null);
  return <>
    <DropdownTrigger c={c} anchor={anchor} title={value} label={label} open={open} onPress={()=>setOpen(!open)}/>
    <Popover c={c} open={open} onClose={()=>setOpen(false)} anchor={anchor} width="anchor" maxHeight={360} label={label}>{children}</Popover>
  </>;
}
function WorkspaceField({c,label,workspaces,workspaceId,select}:{
  c:Colors; label:string; workspaces:WorkspaceChoice[]; workspaceId?:string; select:(id:string)=>void;
}) {
  const [open,setOpen]=useState(false);
  const current=workspaces.find(w=>w.id===workspaceId);
  return <View style={{gap:6}}>
    <Label c={c}>{label}</Label>
    <Select c={c} label={"选择"+label} value={current?current.projectName+" / "+current.name:workspaceId?"工作区 "+workspaceId:"选择工作区"} open={open} setOpen={setOpen}>
      {workspaces.map(w=><MenuItem key={w.id} c={c} title={w.name} detail={w.projectName} selected={w.id===workspaceId}
        onPress={()=>{select(w.id);setOpen(false);}}/>)}
      {!workspaces.length&&<MenuLabel c={c}>暂无可选工作区。</MenuLabel>}
    </Select>
  </View>;
}
function WorktreeFields({c,plan,local,edit}:{
  c:Colors; plan:NonNullable<WorkNode["worktree"]>;local:boolean;edit:(plan:NonNullable<WorkNode["worktree"]>)=>void;
}) {
  const {base,branchName,archiveOnMerge}=plan;
  return <View style={{gap:7}}>
    <Field c={c} title="来源分支 A" value={base} maxLength={240} hint="例如 origin/master"
      onChange={next=>edit({base:next,branchName,archiveOnMerge})}/>
    <Field c={c} title="新分支 B" value={branchName??""} maxLength={240} hint="例如 fix/input-conflict"
      onChange={next=>edit({base,branchName:next,archiveOnMerge})}/>
    {local&&<ToggleRow c={c} title="PR 合并后清理本地工作树" value={!!archiveOnMerge}
      onChange={on=>edit({base,branchName,archiveOnMerge:on})}/>}
  </View>;
}
/** 接力: the upstream node on this host whose workspace this node continues in. */
function RelayField({c,nodes,node,edit}:{c:Colors;nodes:readonly FlowNode[];node:WorkNode;edit:(n:Partial<WorkNode>)=>void}) {
  const [open,setOpen]=useState(false);
  // A relay continues in a workspace on the same host.
  const choices=upstreamAgents(nodes,node.id).filter(candidate=>(candidate.remote?.hostId??"")===(node.remote?.hostId??""));
  const current=choices.find(candidate=>candidate.id===node.relay);
  function choose(id:string) {
    setOpen(false);
    if (id!==node.relay) edit({relay:id,workspaceId:relaySource(nodes,{...node,relay:id})?.workspaceId??""});
  }
  return <View style={{gap:6}}>
    <Label c={c}>接力节点</Label>
    {!!choices.length&&<Select c={c} label="选择接力节点" value={current?.name??"选择接力节点"} open={open} setOpen={setOpen}>
      {choices.map(candidate=><MenuItem key={candidate.id} c={c} title={candidate.name} selected={candidate.id===node.relay}
        onPress={()=>choose(candidate.id)}/>)}
    </Select>}
    {!choices.length?<Label c={c} muted>这个节点之前还没有同一主机上的任务节点。</Label>:
      current?<Label c={c} muted>本节点在「{current.name}」的工作区里继续执行。</Label>:
      !!node.relay&&<Text style={{color:c.statusWarning,fontSize:12}}>原接力节点已不在这个节点之前，请重新选择。</Text>}
  </View>;
}
type WorkTab="prompt"|"deliverables"|GuidanceGroup;
/** The node's work in four tabs: what to do, what to hand in, and the limits and encouragements it works under. */
function NodeWorkTabs({c,node,hostId,edit,cwd,provider}:{c:Colors;node:WorkNode;hostId:string;edit:(n:Partial<WorkNode>)=>void;cwd?:string;provider?:string}) {
  const [tab,setTab]=useState<WorkTab>("prompt");
  const items=node.deliverables??[];
  return <View style={{gap:8}}>
    <Segmented<WorkTab> c={c} grow value={tab} onChange={setTab} items={[{key:"prompt",title:"任务说明"},
      {key:"deliverables",title:items.length?"交付内容 · "+items.length:"交付内容"},{key:"constraints",title:"约束"},{key:"encouragements",title:"鼓励"}]}/>
    {tab==="prompt"?<Field c={c} title="任务说明" bare value={node.prompt} maxLength={14000} minHeight={140} autoGrow hint="说明这个节点要完成什么" onChange={prompt=>edit({prompt})}/>:
      tab==="deliverables"?<Deliverables c={c} items={items} change={deliverables=>edit({deliverables})}/>:
      <GuidanceFields key={tab} c={c} node={node} edit={edit} hostId={hostId} cwd={cwd} provider={provider} only={tab}/>}
  </View>;
}
/**
 * A node's host, workspace, and Agent Profile. 「新建工作区」 creates the node's own workspace, in a checkout it picks or in a
 * new worktree. 「沿用工作区」 runs in an existing workspace, or with 接力 in the workspace of a node before it.
 */
/**
 * A task's host, workspace and profile. `hosts` limits the hosts a node of a running run may use: the run's hosts for
 * a new node, and its own host once the run placed it.
 */
export function WorkFields({c,nodes,node,hostId,hosts:allowed,edit,profiles:localProfiles,workspaces:localWorkspaces}:{c:Colors;nodes:readonly FlowNode[];node:WorkNode;hostId:string;
  hosts?:readonly string[];edit:(n:Partial<WorkNode>)=>void;profiles:ProfileList;workspaces:WorkspaceChoice[]}) {
  const [showProfiles,setShowProfiles]=useState(false);
  const [showHosts,setShowHosts]=useState(false), [showProjects,setShowProjects]=useState(false);
  const [,updateHosts]=useReducer((value:number)=>value+1,0);
  useEffect(()=>hostRpcSources.subscribe(()=>updateHosts()),[]);
  const hosts=useHosts();
  const remote=node.remote;
  const target=hosts.find(host=>host.serverId===remote?.hostId);
  const remoteRpc=target?.status==="online"?hostRpcSources.get(target.serverId):undefined;
  const remoteProfiles=useQuery({queryKey:["flow-native-profiles",remote?.hostId],enabled:!!remoteRpc,
    queryFn:()=>remoteRpc!(profilesRpc,{}),staleTime:15000,retry:false});
  const remoteWorkspaces=useQuery({queryKey:["flow-workspace-list",remote?.hostId],enabled:!!remoteRpc&&remote?.mode==="existing",
    queryFn:()=>remoteRpc!(catalogRpc,{}),staleTime:15000,retry:false});
  const projects=useQuery({queryKey:["flow-remote-projects",remote?.hostId],enabled:target?.status==="online"&&remote?.mode==="new",
    queryFn:async()=>(await getPaseoClient(remote!.hostId).projects.list()).projects,staleTime:15000,retry:false});
  const profiles=remote?{choices:remoteProfiles.data??[],loading:remoteProfiles.isFetching,error:remoteRpc?remoteProfiles.error?.message:"请连接运行 Flow 插件的执行主机。",
    refresh:()=>{if(remoteRpc) void remoteProfiles.refetch();}}:localProfiles;
  const workspaces=remote?remoteWorkspaces.data??[]:localWorkspaces;
  const hostName=remote?target?.label??remote.hostId:hosts.find(host=>host.serverId===hostId)?.label??"当前主机";
  const newWorkspace=remote?.mode==="new";
  const projectChoices=projects.data?.filter(project=>project.projectRootPath)??[];
  const projectName=(project:typeof projectChoices[number])=>project.projectCustomName||project.projectDisplayName;
  const project=projectChoices.find(project=>project.projectId===remote?.projectId);
  const localName=hosts.find(host=>host.serverId===hostId)?.label??"当前主机";
  function chooseHost(value?:string) {
    setShowHosts(false);
    if (value===remote?.hostId) return;
    setShowProfiles(false);
    edit({remote:value?{hostId:value,mode:"new"}:undefined,workspaceId:"",profileId:"",provider:undefined,worktree:undefined,reuse:undefined,relay:undefined});
  }
  const relaying=node.relay!==undefined;
  const reusing=relaying||!!node.reuse||(remote?.mode==="existing"&&!node.worktree);
  function chooseMode(mode:"new"|"reuse") {
    if ((mode==="reuse")===reusing) return;
    const cleared={reuse:undefined,relay:undefined,worktree:undefined};
    if (remote) edit({...cleared,remote:{hostId:remote.hostId,mode:mode==="reuse"?"existing":"new"},workspaceId:""});
    else edit({...cleared,...(mode==="reuse"&&{reuse:true})});
  }
  function chooseCreate(kind:"pick"|"worktree") {
    if ((kind==="worktree")===!!node.worktree) return;
    if (remote) edit({remote:{hostId:remote.hostId,mode:kind==="worktree"?"existing":"new"},worktree:kind==="worktree"?{base:""}:undefined,workspaceId:""});
    else edit({worktree:kind==="worktree"?{base:""}:undefined});
  }
  function chooseRelay(on:boolean) {
    if (on===relaying) return;
    // On another host, 沿用 is that host's existing workspace mode.
    if (remote) edit({relay:on?"":undefined,remote:{hostId:remote.hostId,mode:"existing"},worktree:undefined,workspaceId:""});
    else edit(on?{relay:"",reuse:undefined}:{relay:undefined,reuse:true});
  }
  const workspaceField=(label:string)=><WorkspaceField c={c} label={label} workspaces={workspaces} workspaceId={node.workspaceId}
    select={workspaceId=>{if(workspaceId!==node.workspaceId)edit({workspaceId});}}/>;
  const chosen=profiles.choices.find(p=>p.id===node.profileId);
  const describe=(p:ProfileChoice)=>[p.provider,p.model,p.modeId,p.thinkingOptionId].filter(Boolean).join(" · ");
  return <>
    <NodeWorkTabs c={c} node={node} edit={edit} hostId={remote?.hostId??hostId} cwd={workspaces.find(w=>w.id===node.workspaceId)?.cwd}
      provider={chosen?.provider??(node.profileId?undefined:node.provider)}/>
    <View style={{gap:6}}>
      <Label c={c}>执行主机</Label>
      <Select c={c} label="选择执行主机" value={hostName} open={showHosts} setOpen={setShowHosts}>
        {(!allowed||allowed.includes(hostId))&&<MenuItem c={c} title={localName} selected={!remote} onPress={()=>chooseHost()}/>}
        {hosts.filter(host=>host.serverId!==hostId&&(!allowed||allowed.includes(host.serverId))).map(host=><MenuItem key={host.serverId} c={c} title={host.label}
          selected={remote?.hostId===host.serverId} onPress={()=>chooseHost(host.serverId)}/>)}
      </Select>
    </View>
    <View style={{gap:6}}>
      <Label c={c}>执行工作区</Label>
      <Segmented<"new"|"reuse"> c={c} grow value={reusing?"reuse":"new"} onChange={chooseMode}
        items={[{key:"new",title:"新建工作区"},{key:"reuse",title:"沿用工作区"}]}/>
      {reusing?<>
        <ToggleRow c={c} title="接力模式" value={relaying} onChange={chooseRelay}
          detail="接本图中排在这个节点之前、同一主机上的一个节点的工作区。"/>
        {relaying?<RelayField c={c} nodes={nodes} node={node} edit={edit}/>:workspaceField("工作区")}
      </>:<>
      <Segmented<"pick"|"worktree"> c={c} grow value={node.worktree?"worktree":"pick"} onChange={chooseCreate}
        items={[{key:"pick",title:"选择工作树"},{key:"worktree",title:"新建工作树"}]}/>
      {node.worktree?<>
        {workspaceField("仓库工作区")}
        <WorktreeFields c={c} plan={node.worktree} local={!remote} edit={worktree=>edit({worktree})}/>
      </>:newWorkspace?<>
        <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
          <Text style={{flex:1,minWidth:0,color:c.foregroundMuted,fontSize:12,lineHeight:17}}>选择 {hostName} 上的项目。Flow 到达此节点时会在该项目中新建工作区。</Text>
          {target?.status==="online"&&<Button c={c} size="sm" tone="ghost" iconOnly icon="RotateCw" title="刷新项目列表" disabled={projects.isFetching} onPress={()=>void projects.refetch()}/>}
        </View>
        {target?.status!=="online"?<Label c={c} muted>连接 {hostName} 后可读取项目。</Label>:<>
          {!!projectChoices.length&&<Select c={c} label="选择项目" value={project?projectName(project):"选择项目"} open={showProjects} setOpen={setShowProjects}>
            {projectChoices.map(choice=><MenuItem key={choice.projectId} c={c} title={projectName(choice)} selected={choice.projectId===remote.projectId}
              onPress={()=>{edit({remote:{...remote,projectId:choice.projectId}});setShowProjects(false);}}/>)}
          </Select>}
          {projects.isFetching&&<Label c={c} muted>读取项目中…</Label>}
          {projects.error&&<Text style={{color:c.statusDanger,fontSize:12}}>读取 {hostName} 的项目失败。{projects.error.message}</Text>}
          {projects.isSuccess&&!projectChoices.length&&<Label c={c} muted>请在 {hostName} 的 Paseo 中添加项目，再刷新列表。</Label>}
          {projects.isSuccess&&remote.projectId&&!projectChoices.some(project=>project.projectId===remote.projectId)&&
            <Text style={{color:c.statusWarning,fontSize:12}}>原项目在 {hostName} 已不可用，请重新选择。</Text>}
        </>}
      </>:workspaceField("工作树")}
      </>}
    </View>
    <View style={{borderTopWidth:1,borderColor:c.border,paddingTop:13,gap:6}}>
      <SectionHeader c={c} title="Agent Profile" trailing={<Button c={c} size="sm" tone="ghost" icon="RotateCw" title={profiles.loading?"读取中…":"刷新"}
        label="刷新 Agent Profiles" disabled={profiles.loading} onPress={profiles.refresh}/>}/>
      {!!profiles.choices.length&&<Select c={c} label="选择 Agent Profile" value={chosen?.name??"选择 Paseo Agent Profile"} open={showProfiles} setOpen={setShowProfiles}>
        {profiles.choices.map(p=><MenuItem key={p.id} c={c} title={p.name} detail={describe(p)} selected={p.id===node.profileId}
          onPress={()=>{edit({profileId:p.id,provider:undefined});setShowProfiles(false);}}/>)}
      </Select>}
      {chosen&&<Label c={c} muted>{describe(chosen)}</Label>}
      {!profiles.loading&&!profiles.error&&node.profileId&&!chosen&&<Text style={{color:c.statusWarning,fontSize:12}}>原 Profile 在此主机已不可用，请重新选择。</Text>}
      {profiles.error?<Text style={{color:c.statusDanger,fontSize:12}}>{profiles.error}</Text>:
        !profiles.choices.length&&<Label c={c} muted>{profiles.loading?"正在读取主机配置…":"此主机暂无 Agent Profile。在 Paseo 设置的 Agent Profiles 中新建后，点刷新。"}</Label>}
    </View>
  </>;
}
