import { useEffect, useReducer, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { getPaseoClient, useHosts } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { canMentionAll, catalogRpc, profilesRpc, type FlowNode, type ProfileChoice, type WorkNode } from "../shared/flow";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Button, Field, Label, ListCard, ListRow, Row, SectionHeader, Segmented, ToggleRow, key, type Colors, type WorkspaceChoice } from "./flow-ui";
import { Deliverables } from "./flow-deliverables";
import { GuidanceFields } from "./flow-guidance-fields";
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
function Selector({c,label,value,expanded,toggle}:{c:Colors;label:string;value:string;expanded:boolean;toggle:()=>void}){
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{expanded}} onPress={toggle}
    style={{backgroundColor:c.surface0,borderColor:expanded?c.accent:c.border,borderWidth:1,borderRadius:7,paddingHorizontal:10,paddingVertical:8,flexDirection:"row",alignItems:"center",gap:8}}>
    <Text numberOfLines={1} style={{flex:1,color:c.foreground,fontSize:13}}>{value}</Text>
    <View style={{transform:[{rotate:expanded?"180deg":"0deg"}]}}><Icon name="ChevronDown" size={14} color={c.foregroundMuted}/></View>
  </Pressable>;
}
function WorkspaceField({c,label,workspaces,workspaceId,select}:{
  c:Colors; label:string; workspaces:WorkspaceChoice[]; workspaceId?:string; select:(id:string)=>void;
}) {
  const [expanded,setExpanded]=useState(false);
  const current=workspaces.find(w=>w.id===workspaceId);
  const title=(w:WorkspaceChoice)=>w.projectName+" / "+w.name;
  return <View style={{gap:6}}>
    <Label c={c}>{label}</Label>
    <Selector c={c} label={"选择"+label} value={current?title(current):workspaceId?"工作区 "+workspaceId:"选择工作区"}
      expanded={expanded} toggle={()=>setExpanded(!expanded)}/>
    {expanded&&<Row>{workspaces.map(w=><Button key={w.id} c={c} size="sm" tone="outline" title={title(w)} active={w.id===workspaceId}
      onPress={()=>{select(w.id);setExpanded(false);}}/>)}
      {!workspaces.length&&<Label c={c} muted>暂无可选工作区。</Label>}
    </Row>}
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
export function WorkFields({c,node,hostId,edit,profiles:localProfiles,workspaces:localWorkspaces}:{c:Colors;node:WorkNode;hostId:string;edit:(n:Partial<WorkNode>)=>void;profiles:ProfileList;workspaces:WorkspaceChoice[]}) {
  const [showProfiles,setShowProfiles]=useState(false);
  const [showHosts,setShowHosts]=useState(false);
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
  function chooseHost(value?:string) {
    setShowHosts(false);
    if (value===remote?.hostId) return;
    setShowProfiles(false);
    edit({remote:value?{hostId:value,mode:"existing"}:undefined,workspaceId:"",profileId:"",provider:undefined,worktree:undefined});
  }
  const chosen=profiles.choices.find(p=>p.id===node.profileId);
  const describe=(p:ProfileChoice)=>[p.provider,p.model,p.modeId,p.thinkingOptionId].filter(Boolean).join(" · ");
  return <>
    <Field c={c} title="任务说明" value={node.prompt} maxLength={14000} minHeight={140} autoGrow heading hint="说明这个节点要完成什么" onChange={prompt=>edit({prompt})}/>
    <Deliverables c={c} items={node.deliverables??[]} change={deliverables=>edit({deliverables})}/>
    <ToggleRow c={c} title="允许本节点 @全员" value={canMentionAll(node)} onChange={allowMentionAll=>edit({allowMentionAll})}/>
    <GuidanceFields c={c} node={node} edit={edit} hostId={remote?.hostId??hostId} cwd={workspaces.find(w=>w.id===node.workspaceId)?.cwd}
      provider={chosen?.provider??(node.profileId?undefined:node.provider)}/>
    <View style={{gap:6}}>
      <Label c={c}>执行主机</Label>
      <Selector c={c} label="选择执行主机" value={hostName}
        expanded={showHosts} toggle={()=>setShowHosts(!showHosts)}/>
      {showHosts&&<Row>
        <Button c={c} size="sm" tone="outline" title={hosts.find(host=>host.serverId===hostId)?.label??"当前主机"} active={!remote} onPress={()=>chooseHost()}/>
        {hosts.filter(host=>host.serverId!==hostId).map(host=><Button key={host.serverId} c={c} size="sm" tone="outline" title={host.label}
          active={remote?.hostId===host.serverId} onPress={()=>chooseHost(host.serverId)}/>)}
      </Row>}
    </View>
    <View style={{gap:6}}>
      {remote&&<Label c={c}>执行工作区</Label>}
      {remote&&<Segmented<"existing"|"new"> c={c} grow value={remote.mode}
        onChange={mode=>{if(remote.mode!==mode)edit({remote:{hostId:remote.hostId,mode},workspaceId:"",worktree:undefined});}}
        items={[{key:"existing",title:"选择基准工作区"},{key:"new",title:"运行时新建工作区"}]}/>}
      {newWorkspace?<>
        <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
          <Text style={{flex:1,minWidth:0,color:c.foregroundMuted,fontSize:12,lineHeight:17}}>选择 {hostName} 上的项目。Flow 到达此节点时会在该项目中新建工作区。</Text>
          {target?.status==="online"&&<Button c={c} size="sm" tone="ghost" iconOnly icon="RefreshCw" title="刷新项目列表" disabled={projects.isFetching} onPress={()=>void projects.refetch()}/>}
        </View>
        {target?.status!=="online"?<Label c={c} muted>连接 {hostName} 后可读取项目。</Label>:<>
          {!!projectChoices.length&&<Row>{projectChoices.map(project=><Button key={project.projectId} c={c} size="sm" tone="outline"
            title={project.projectCustomName||project.projectDisplayName} active={project.projectId===remote.projectId}
            onPress={()=>edit({remote:{...remote,projectId:project.projectId}})}/>)}</Row>}
          {projects.isFetching&&<Label c={c} muted>读取项目中…</Label>}
          {projects.error&&<Text style={{color:c.statusDanger,fontSize:12}}>读取 {hostName} 的项目失败。{projects.error.message}</Text>}
          {projects.isSuccess&&!projectChoices.length&&<Label c={c} muted>请在 {hostName} 的 Paseo 中添加项目，再刷新列表。</Label>}
          {projects.isSuccess&&remote.projectId&&!projectChoices.some(project=>project.projectId===remote.projectId)&&
            <Text style={{color:c.statusWarning,fontSize:12}}>原项目在 {hostName} 已不可用，请重新选择。</Text>}
        </>}
      </>:<>
        <Segmented<"existing"|"worktree"> c={c} grow value={node.worktree?"worktree":"existing"} onChange={mode=>{
          if(mode==="existing"&&node.worktree)edit({worktree:undefined});
          if(mode==="worktree"&&!node.worktree)edit({worktree:{base:""}});
        }} items={[{key:"existing",title:"使用已有工作区"},{key:"worktree",title:"新建工作树"}]}/>
        <WorkspaceField c={c} label={node.worktree?"仓库工作区":"执行工作区"} workspaces={workspaces} workspaceId={node.workspaceId}
          select={workspaceId=>{if(workspaceId!==node.workspaceId)edit({workspaceId});}}/>
        {node.worktree&&<WorktreeFields c={c} plan={node.worktree} local={!remote}
          edit={worktree=>edit({worktree})}/>}
      </>}
    </View>
    <View style={{borderTopWidth:1,borderColor:c.border,paddingTop:13,gap:6}}>
      <SectionHeader c={c} title="Agent Profile" trailing={<Button c={c} size="sm" tone="ghost" icon="RefreshCw" title={profiles.loading?"读取中…":"刷新"}
        label="刷新 Agent Profiles" disabled={profiles.loading} onPress={profiles.refresh}/>}/>
      {!!profiles.choices.length&&<Selector c={c} label="选择 Agent Profile" value={chosen?.name??"选择 Paseo Agent Profile"} expanded={showProfiles} toggle={()=>setShowProfiles(!showProfiles)}/>}
      {showProfiles&&<ListCard c={c}>{profiles.choices.map(p=><ListRow key={p.id} c={c} title={p.name} detail={describe(p)}
        leading={<View style={{width:16,alignItems:"center"}}>{p.id===node.profileId&&<Icon name="Check" size={16} color={c.foreground}/>}</View>}
        onPress={()=>{edit({profileId:p.id,provider:undefined});setShowProfiles(false);}}/>)}</ListCard>}
      {chosen && !showProfiles && <Label c={c} muted>{describe(chosen)}</Label>}
      {!profiles.loading&&!profiles.error&&node.profileId&&!chosen&&<Text style={{color:c.statusWarning,fontSize:12}}>原 Profile 在此主机已不可用，请重新选择。</Text>}
      {profiles.error?<Text style={{color:c.statusDanger,fontSize:12}}>{profiles.error}</Text>:
        !profiles.choices.length&&<Label c={c} muted>{profiles.loading?"正在读取主机配置…":"此主机暂无 Agent Profile。在 Paseo 设置的 Agent Profiles 中新建后，点刷新。"}</Label>}
    </View>
  </>;
}
