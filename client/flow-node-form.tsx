import { useEffect, useReducer, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { getPaseoClient, useHosts, useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { catalogRpc, profilesRpc, units, worktreeBranchesRpc, type FlowNode, type ProfileChoice, type WorkNode } from "../shared/flow";
import { Button, Field, Label, Row, key, type Colors, type WorkspaceChoice } from "./flow-ui";
import { Deliverables } from "./flow-deliverables";
import { GuidanceFields } from "./flow-guidance-fields";
import type { Point } from "./flow-geometry";
import { hostRpcSources } from "./host-rpc";

export function createDraftNode(kind:FlowNode["kind"],position:Point):FlowNode {
  const base={id:key(),...position};
  if(kind==="agent")return {...base,kind,name:"新节点",workspaceId:"",profileId:"",deliverables:[],prompt:"",skill:"",join:"any",next:[]};
  const decision={...base,yes:null,no:null};
  if(kind==="human")return {...decision,kind,name:"我认为 OK？"};
  if(kind==="webhook")return {...decision,kind,name:"PR 合并？",event:"either",pullRequest:{autoMerge:false}};
  return {...decision,kind,name:"指标达标？",rule:{mode:"atMost",threshold:0,unit:"ms",file:""}};
}

const modeNames={decrease:"降低百分比",increase:"提高百分比",atMost:"最多",atLeast:"至少"} as const;
type MetricNode = Extract<FlowNode,{kind:"metric"}>;
export function MetricFields({c,node,workspaces,legacyWorkspaceId,edit}:{
  c:Colors; node:MetricNode; workspaces:WorkspaceChoice[]; legacyWorkspaceId?:string; edit:(patch:Partial<MetricNode>)=>void;
}){
  const {rule}=node;
  const update=(next:MetricNode["rule"])=>edit({rule:next});
  const [draft,setDraft]=useState(String(rule.threshold));
  const percent=rule.mode==="increase"||rule.mode==="decrease";
  return <View style={{gap:8}}><Row>{(Object.keys(modeNames) as MetricNode["rule"]["mode"][]).map(mode=><Button key={mode} c={c} title={modeNames[mode]} active={rule.mode===mode} onPress={()=>update({...rule,mode})}/>)}</Row>
    <Field c={c} title={percent?"阈值（%）":"阈值"} value={draft} onChange={v=>{setDraft(v);update({...rule,threshold:v.trim()&&Number.isFinite(Number(v))?Number(v):NaN});}}/>
    {!Number.isFinite(rule.threshold)&&<Text style={{color:c.statusDanger}}>请输入数值阈值</Text>}
    {!percent&&<Row>{units.map(unit=><Button key={unit} c={c} title={unit} active={unit===rule.unit} onPress={()=>update({...rule,unit})}/>)}</Row>}
    <WorkspaceField c={c} label="指标文件工作区" workspaces={workspaces} workspaceId={node.workspaceId??legacyWorkspaceId}
      select={workspaceId=>edit({workspaceId})}/>
    <Field c={c} title="指标 JSON · 相对节点工作区路径" value={rule.file} hint="results/metrics.json" onChange={file=>update({...rule,file})}/>
    <Label c={c} muted>{'格式示例　{"baseline":{"value":16,"unit":"ms"},"current":{"value":10,"unit":"ms"}}'}</Label>
  </View>;
}

export interface ProfileList {
  choices:ProfileChoice[]; loading:boolean; error?:string; refresh:()=>void;
}
function Selector({c,label,value,expanded,toggle}:{c:Colors;label:string;value:string;expanded:boolean;toggle:()=>void}){
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{expanded}} onPress={toggle}
    style={{backgroundColor:c.surface0,borderColor:expanded?c.accent:c.border,borderWidth:1,borderRadius:7,paddingHorizontal:10,paddingVertical:8,flexDirection:"row",alignItems:"center",gap:8}}>
    <Text numberOfLines={1} style={{flex:1,color:c.foreground,fontSize:13}}>{value}</Text>
    <Text style={{color:c.foregroundMuted}}>{expanded?"▴":"▾"}</Text>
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
    {expanded&&<Row>{workspaces.map(w=><Button key={w.id} c={c} title={title(w)} active={w.id===workspaceId}
      onPress={()=>{select(w.id);setExpanded(false);}}/>)}
      {!workspaces.length&&<Label c={c} muted>暂无可选工作区。</Label>}
    </Row>}
  </View>;
}
function WorktreeFields({c,node,hostId,edit,remoteRpc}:{
  c:Colors; node:WorkNode;hostId:string; edit:(n:Partial<WorkNode>)=>void; remoteRpc?:ReturnType<typeof hostRpcSources.get>;
}) {
  const plan=node.worktree!;
  const [expanded,setExpanded]=useState(false);
  const [search,setSearch]=useState("");
  const readBranches=useRpc(worktreeBranchesRpc);
  const branches=useQuery({
    queryKey:["flow-worktree-branches",hostId,node.workspaceId],
    enabled:expanded&&!!node.workspaceId&&(!node.remote||!!remoteRpc),
    queryFn:()=>node.remote?remoteRpc!(worktreeBranchesRpc,{workspace:node.workspaceId}):readBranches({workspace:node.workspaceId}),
    staleTime:15000,retry:false,
  });
  const label=(ref:string)=>ref.replace(/^refs\/(heads|remotes)\//,"");
  const matching=(branches.data??[]).filter(ref=>label(ref).toLowerCase().includes(search.trim().toLowerCase()));
  function change(patch:{base?:string;branchName?:string}){
    const {base,branchName,archiveOnMerge}=plan;
    edit({worktree:{base,branchName,archiveOnMerge,branchMode:"exact",...patch}});
  }
  return <View style={{gap:7}}>
    <Field c={c} title="新分支名" value={plan.branchName??""} maxLength={240} hint="例如 fix/input-conflict"
      onChange={branchName=>change({branchName})}/>
    {!plan.branchName&&<Label c={c} muted>{plan.branchMode==="exact"?"运行前请填写新分支名。":"旧配置会自动命名。填写新分支名即可改用手动命名。"}</Label>}
    <Label c={c}>来源分支</Label>
    <Selector c={c} label="选择来源分支" value={label(plan.base)||"选择来源分支"}
      expanded={expanded} toggle={()=>{setSearch("");setExpanded(!expanded);}}/>
    {expanded&&<>
      <Field c={c} title="搜索或输入分支" value={search} maxLength={240} hint="例如 main、origin/dev/0.4.10" onChange={setSearch}/>
      <Row><Button c={c} title="使用输入的分支" disabled={!search.trim()} onPress={()=>{change({base:search.trim()});setExpanded(false);}}/>
        {!!node.workspaceId&&(!node.remote||!!remoteRpc)&&<Button c={c} title="刷新分支" disabled={branches.isFetching} onPress={()=>void branches.refetch()}/>}</Row>
      {!node.workspaceId?<Label c={c} muted>选定仓库工作区后可读取分支。</Label>:
       node.remote&&!remoteRpc?<Label c={c} muted>连接执行主机后可读取分支。</Label>:
       branches.isFetching?<Label c={c} muted>正在读取分支…</Label>:
       branches.error?<Label c={c} muted>读取分支失败。{branches.error.message}</Label>:null}
      {matching.slice(0,20).map(ref=><Button key={ref} c={c}
        title={label(ref)+(matching.some(other=>other!==ref&&label(other)===label(ref))&&ref.startsWith("refs/heads/")?"（本地）":"")}
        active={ref===plan.base} onPress={()=>{change({base:ref});setExpanded(false);}}/>)}
      {matching.length>20&&<Label c={c} muted>还有 {matching.length-20} 条结果，可继续搜索。</Label>}
    </>}
    {plan.branchMode!=="exact"&&!!plan.createFrom&&<Label c={c} muted>旧配置会在来源分支缺失时从 {plan.createFrom} 创建。重新选择来源分支后使用新配置。</Label>}
    {!node.remote&&<Row><Button c={c} title="PR 合并后清理本地工作树" active={!!plan.archiveOnMerge}
      onPress={()=>edit({worktree:{...plan,archiveOnMerge:!plan.archiveOnMerge}})}/></Row>}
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
  const profiles=remote?{choices:remoteProfiles.data??[],loading:remoteProfiles.isFetching,error:remoteRpc?remoteProfiles.error?.message:"请连接运行 CoCo 工作台的执行主机。",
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
    <GuidanceFields c={c} node={node} edit={edit} hostId={remote?.hostId??hostId} cwd={workspaces.find(w=>w.id===node.workspaceId)?.cwd}
      provider={chosen?.provider??(node.profileId?undefined:node.provider)}/>
    <View style={{gap:6}}>
      <Label c={c}>执行主机</Label>
      <Selector c={c} label="选择执行主机" value={hostName}
        expanded={showHosts} toggle={()=>setShowHosts(!showHosts)}/>
      {showHosts&&<Row>
        <Button c={c} title={hosts.find(host=>host.serverId===hostId)?.label??"当前主机"} active={!remote} onPress={()=>chooseHost()}/>
        {hosts.filter(host=>host.serverId!==hostId).map(host=><Button key={host.serverId} c={c} title={host.label}
          active={remote?.hostId===host.serverId} onPress={()=>chooseHost(host.serverId)}/>)}
      </Row>}
    </View>
    <View style={{gap:6}}>
      {remote&&<Label c={c}>执行工作区</Label>}
      {remote&&<Row>{(["existing","new"] as const).map(mode=><Button key={mode} c={c} title={mode==="existing"?"选择基准工作区":"运行时新建工作区"}
        active={remote.mode===mode} onPress={()=>{if(remote.mode!==mode)edit({remote:{hostId:remote.hostId,mode},workspaceId:"",worktree:undefined});}}/>)}</Row>}
      {newWorkspace?<>
        <Label c={c} muted>选择 {hostName} 上的项目。Flow 到达此节点时会在该项目中新建工作区。</Label>
        {target?.status!=="online"?<Label c={c} muted>连接 {hostName} 后可读取项目。</Label>:<>
          <Row>{projectChoices.map(project=><Button key={project.projectId} c={c}
            title={project.projectCustomName||project.projectDisplayName} active={project.projectId===remote.projectId}
            onPress={()=>edit({remote:{...remote,projectId:project.projectId}})}/>)}</Row>
          {projects.isFetching&&<Label c={c} muted>读取项目中…</Label>}
          {projects.error&&<Text style={{color:c.statusDanger}}>读取 {hostName} 的项目失败。{projects.error.message}</Text>}
          {projects.isSuccess&&!projectChoices.length&&<Label c={c} muted>请在 {hostName} 的 Paseo 中添加项目，再刷新列表。</Label>}
          {projects.isSuccess&&remote.projectId&&!projectChoices.some(project=>project.projectId===remote.projectId)&&
            <Text style={{color:c.statusWarning}}>原项目在 {hostName} 已不可用，请重新选择。</Text>}
          {!projects.isFetching&&(projects.isError||!projectChoices.length)&&
            <Row><Button c={c} title="刷新项目列表" onPress={()=>void projects.refetch()}/></Row>}
        </>}
      </>:<>
        <Row><Button c={c} title="使用已有工作区" active={!node.worktree}
          onPress={()=>{if(node.worktree)edit({worktree:undefined});}}/>
          <Button c={c} title="新建工作树" active={!!node.worktree}
            onPress={()=>{if(!node.worktree)edit({worktree:{base:"",branchMode:"exact"}});}}/></Row>
        <WorkspaceField c={c} label={node.worktree?"仓库工作区":"执行工作区"} workspaces={workspaces} workspaceId={node.workspaceId}
          select={workspaceId=>{
            if(workspaceId===node.workspaceId)return;
            edit({workspaceId,...(node.worktree&&{worktree:{base:"",branchName:node.worktree.branchName,
              branchMode:"exact",archiveOnMerge:node.worktree.archiveOnMerge}})});
          }}/>
        {node.worktree&&<WorktreeFields key={node.id+":"+node.workspaceId} c={c} node={node}
          hostId={remote?.hostId??hostId} edit={edit} remoteRpc={remoteRpc}/>}
      </>}
    </View>
    <View style={{borderTopWidth:1,borderColor:c.border,paddingTop:13,gap:6}}>
      <View style={{flexDirection:"row",justifyContent:"space-between",alignItems:"center"}}>
        <Label c={c}>Agent Profile</Label>
        <Pressable accessibilityRole="button" accessibilityLabel="刷新 Agent Profiles" disabled={profiles.loading} onPress={profiles.refresh} hitSlop={5}>
          <Text style={{fontSize:12,color:c.accent}}>{profiles.loading?"读取中…":"刷新"}</Text>
        </Pressable>
      </View>
      {!!profiles.choices.length&&<Selector c={c} label="选择 Agent Profile" value={chosen?.name??"选择 Paseo Agent Profile"} expanded={showProfiles} toggle={()=>setShowProfiles(!showProfiles)}/>}
      {showProfiles&&profiles.choices.map(p=><Pressable key={p.id} accessibilityRole="button" accessibilityLabel={p.name} onPress={()=>{
        edit({profileId:p.id,provider:undefined});setShowProfiles(false);
      }} style={{gap:3,padding:9,borderRadius:5,backgroundColor:p.id===node.profileId?c.surface2:c.surface0}}>
        <Text style={{color:c.foreground,fontSize:13,fontWeight:"600"}}>{p.name}</Text><Label c={c} muted>{describe(p)}</Label>
      </Pressable>)}
      {chosen && !showProfiles && <Label c={c} muted>{describe(chosen)}</Label>}
      {!profiles.loading&&!profiles.error&&node.profileId&&!chosen&&<Text style={{color:c.statusWarning,fontSize:12}}>原 Profile 在此主机已不可用，请重新选择。</Text>}
      {profiles.error?<Text style={{color:c.statusDanger,fontSize:12}}>{profiles.error}</Text>:
        !profiles.choices.length&&<Label c={c} muted>{profiles.loading?"正在读取主机配置…":"此主机暂无 Agent Profile。在 Paseo 设置的 Agent Profiles 中新建后，点刷新。"}</Label>}
    </View>
  </>;
}
