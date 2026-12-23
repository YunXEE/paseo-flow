import { Text } from "./flow-theme";
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { getPaseoClient, useHosts, useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { catalogRpc, gitBranchesRpc, profilesRpc, projectWorktreesRpc, relaySource, runNodeHosts, upstreamAgents, type BranchChoice, type FlowNode, type ProfileChoice, type Run, type WorkNode, type WorktreeChoice } from "../shared/flow";
import { Button, DropdownTrigger, Field, Label, MenuItem, Segmented, ToggleRow, key, type Colors, type WorkspaceChoice } from "./flow-ui";
import { MenuField, MenuLabel, Popover } from "./popover";
import { Deliverables } from "./flow-deliverables";
import { GuidanceFields, type GuidanceGroup } from "./flow-guidance-fields";
import type { Point } from "./flow-geometry";
import { hostRpcSources } from "./host-rpc";
import { chinese, shortDate, tr, trText } from "./i18n";

export function createDraftNode(kind:FlowNode["kind"],position:Point):FlowNode {
  const base={id:key(),...position};
  if(kind==="agent")return {...base,kind,name:tr("新节点"),workspaceId:"",profileId:"",deliverables:[],prompt:"",skill:"",join:"all",next:[]};
  const decision={...base,yes:null,no:null};
  if(kind==="human")return {...decision,kind,name:tr("我认为 OK？")};
  return {...decision,kind,name:tr("PR 合并？"),event:"either",pullRequest:{autoMerge:false}};
}

export interface ProfileList {
  choices:ProfileChoice[]; loading:boolean; error?:string; refresh:()=>void;
}
/** Profiles always come from the host. A suggested profile is optional and never changes the node's own binding. */
export function ProfileField({c,profiles,selected,multiple=false,choose}:{
  c:Colors;profiles:ProfileList;selected:readonly string[];multiple?:boolean;choose:(id:string)=>void;
}) {
  const [open,setOpen]=useState(false);
  const chosen=multiple?undefined:profiles.choices.find(p=>p.id===selected[0]);
  const describe=(p:ProfileChoice)=>[p.provider,p.model,p.modeId,p.thinkingOptionId].filter(Boolean).join(" · ");
  return <View style={{gap:8,minWidth:0}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <Text style={{color:c.foregroundMuted,fontSize:14,flex:1}}>Paseo Agent Profile</Text>
      <Button c={c} size="sm" tone="ghost" icon="RotateCw" title={profiles.loading?tr("读取中…"):tr("刷新")}
        label={tr("刷新 Agent Profiles")} disabled={profiles.loading} onPress={profiles.refresh}/>
    </View>
    {!!profiles.choices.length&&<Select c={c} label={multiple?tr("选择建议子代理"):tr("选择 Agent Profile")} value={chosen?.name??tr("选择预设")} open={open} setOpen={setOpen}>
      {profiles.choices.map(p=><MenuItem key={p.id} c={c} title={p.name} detail={describe(p)} selected={selected.includes(p.id)}
        onPress={()=>{choose(p.id);setOpen(false);}}/>)}
    </Select>}
    {chosen&&<Label c={c} muted>{describe(chosen)}</Label>}
    {!multiple&&!profiles.loading&&!profiles.error&&!!selected[0]&&!chosen&&<Text style={{color:c.statusWarning,fontSize:12}}>{tr("原 Profile 在此主机已不可用，请重新选择。")}</Text>}
    {profiles.error?<Text style={{color:c.statusDanger,fontSize:12}}>{profiles.error}</Text>:
      !profiles.choices.length?<Label c={c} muted>{profiles.loading?tr("正在读取主机配置…"):tr("此主机暂无 Agent Profile。在 Paseo 设置的 Agent Profiles 中新建后，点刷新。")}</Label>:
      multiple?<Label c={c} muted>{tr("可多选，点击铅笔编辑用途。")}</Label>:null}
  </View>;
}
/** A form field's select: the shared dropdown trigger across the field, and its choices in a menu as wide as the field. */
function Select({c,label,value,open,setOpen,disabled=false,children}:{c:Colors;label:string;value:string;open:boolean;setOpen:(open:boolean)=>void;
  disabled?:boolean;children:ReactNode}) {
  const anchor=useRef<View>(null);
  return <>
    <DropdownTrigger c={c} anchor={anchor} title={value} label={label} open={open} disabled={disabled} onPress={()=>setOpen(!open)}/>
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
    <Select c={c} label={tr("选择{label}",{label})} value={current?current.projectName+" / "+current.name:workspaceId?tr("工作区 {workspaceId}",{workspaceId}):tr("选择工作区")} open={open} setOpen={setOpen}>
      {workspaces.map(w=><MenuItem key={w.id} c={c} title={w.name} detail={w.projectName} selected={w.id===workspaceId}
        onPress={()=>{select(w.id);setOpen(false);}}/>)}
      {!workspaces.length&&<MenuLabel c={c}>{tr("暂无可选工作区。")}</MenuLabel>}
    </Select>
  </View>;
}
type BranchList={data?:{git:boolean;local:BranchChoice[];remote:BranchChoice[]};loading:boolean;error?:string;refresh:()=>void};
/** The text field accepts future remote branches. The picker still allows an explicit local branch. */
function BranchField({c,plan,sourceChosen,branches,choose}:{c:Colors;plan:NonNullable<WorkNode["worktree"]>;sourceChosen:boolean;branches:BranchList;choose:(ref:string,mode?:"remote")=>void}) {
  const [open,setOpen]=useState(false);
  const anchor=useRef<View>(null);
  const {base,baseMode}=plan;
  const manual=baseMode==="remote" || !base;
  const local=branches.data?.local??[], remote=branches.data?.remote??[];
  const current=manual?undefined:[...local,...remote].find(branch=>branch.ref===base);
  const shown=manual?base:current?.name??(base.startsWith("refs/heads/")?base.slice("refs/heads/".length):base);
  const item=(branch:BranchChoice)=><MenuItem key={branch.ref} c={c} title={branch.name} selected={branch===current}
    onPress={()=>{choose(branch.ref);setOpen(false);}}/>;
  return <View style={{gap:6}}>
    <View ref={anchor} collapsable={false}>
      <Field c={c} title={tr("来源分支 A")} value={shown} hint={tr("例如 dev/0.4.12")} maxLength={240}
        onChange={name=>choose(name,"remote")} trailing={<Button c={c} size="sm" tone="ghost" title={tr("选择分支")}
          label={tr("选择来源分支 A")} disabled={!sourceChosen} onPress={()=>{setOpen(true);branches.refresh();}}/>}/>
    </View>
    <Popover c={c} anchor={anchor} label={tr("选择来源分支 A")} open={open} onClose={()=>setOpen(false)} width="anchor" maxHeight={360}>
      {!!local.length&&<MenuLabel c={c}>{tr("本地分支")}</MenuLabel>}
      {local.map(item)}
      {!!remote.length&&<MenuLabel c={c}>{tr("远端分支")}</MenuLabel>}
      {remote.map(item)}
      {branches.loading&&!branches.data&&<MenuLabel c={c}>{tr("读取分支中…")}</MenuLabel>}
      {!!branches.data&&!local.length&&!remote.length&&<MenuLabel c={c}>{branches.data.git?tr("这个仓库还没有分支。"):tr("这个项目不在 Git 仓库里。")}</MenuLabel>}
      {!!branches.error&&<MenuLabel c={c} tone={c.statusDanger}>{branches.error}</MenuLabel>}
    </Popover>
    {plan.baseNode?<Text style={{color:c.statusWarning,fontSize:12}}>{tr("请重新选择项目并填写固定的来源分支 A。")}</Text>:
      manual?<Label c={c} muted>{tr("运行时从 origin 拉取手填分支。远端没有该分支时，改从 origin/master 创建。")}</Label>:
      !!current&&<Label c={c} muted>{local.includes(current)?tr("本地分支"):tr("远端分支")}</Label>}
    {!manual&&!!branches.data&&!current&&<Text style={{color:c.statusWarning,fontSize:12}}>{tr("仓库里没有「{shown}」，请重新选择。",{shown})}</Text>}
  </View>;
}
type ProjectList={data?:{projectId:string;name:string;root:string;git:boolean}[];loading:boolean;error?:string;refresh:()=>void};
type WorktreeList={data?:{git:boolean;worktrees:WorktreeChoice[]};loading:boolean;error?:string;refresh:()=>void};
// Paths from Paseo and from Git may differ in separators and, on Windows, in case.
const pathKey=(path:string)=>path.replace(/\\/g,"/").replace(/\/+$/,"").toLowerCase();
function commitDate(value?:string) {
  const at=value?new Date(value):undefined;
  if (!at||Number.isNaN(at.getTime())) return undefined;
  return shortDate(at);
}
/**
 * 选择工作树: a project on the node's host, then one of its checkouts — the main one or a linked Git worktree — as
 * Paseo's New workspace picks an existing worktree. Both lists are read again when their menu opens.
 */
/** A project of the node's host, read again when the menu opens. `requireGit` greys out projects outside Git, where a new worktree can't be made. */
function ProjectField({c,hostName,projects,projectId,requireGit=false,choose}:{c:Colors;hostName:string;projects:ProjectList;projectId?:string;
  requireGit?:boolean;choose:(projectId:string,root:string)=>void}) {
  const [open,setOpen]=useState(false);
  const project=projects.data?.find(choice=>choice.projectId===projectId);
  return <View style={{gap:6}}>
    <Label c={c}>{tr("项目")}</Label>
    <Select c={c} label={tr("选择项目")} value={project?.name??tr("选择项目")} open={open}
      setOpen={next=>{setOpen(next);if(next)projects.refresh();}}>
      {(projects.data??[]).map(choice=><MenuItem key={choice.projectId} c={c} title={choice.name} selected={choice.projectId===projectId}
        disabled={requireGit&&!choice.git} note={requireGit&&!choice.git?tr("非 Git"):undefined}
        onPress={()=>{setOpen(false);if(choice.projectId!==projectId)choose(choice.projectId,choice.root);}}/>)}
      {projects.loading&&!projects.data&&<MenuLabel c={c}>{tr("读取项目中…")}</MenuLabel>}
      {!!projects.data&&!projects.data.length&&<MenuLabel c={c}>{tr("请先在 {hostName} 的 Paseo 中添加项目。",{hostName})}</MenuLabel>}
      {!!projects.error&&<MenuLabel c={c} tone={c.statusDanger}>{projects.error}</MenuLabel>}
    </Select>
    {!!projectId&&!!projects.data&&!project&&<Text style={{color:c.statusWarning,fontSize:12}}>{tr("原项目在 {hostName} 已不可用，请重新选择。",{hostName})}</Text>}
    {requireGit&&!!project&&!project.git&&<Text style={{color:c.statusWarning,fontSize:12}}>{tr("这个项目不在 Git 仓库里，请选择 Git 项目。")}</Text>}
  </View>;
}
function CheckoutFields({c,hostName,projects,projectId,path,worktrees,chooseProject,chooseWorktree}:{c:Colors;hostName:string;
  projects:ProjectList;projectId?:string;path?:string;worktrees:WorktreeList;chooseProject:(projectId:string,root:string)=>void;chooseWorktree:(path:string)=>void}) {
  const [showWorktrees,setShowWorktrees]=useState(false), [query,setQuery]=useState("");
  const list=worktrees.data?.worktrees??[];
  const current=path?list.find(worktree=>pathKey(worktree.path)===pathKey(path)):undefined;
  const needle=query.trim().toLowerCase();
  const shown=needle?list.filter(worktree=>worktree.name.toLowerCase().includes(needle)||worktree.path.toLowerCase().includes(needle)):list;
  return <>
    <ProjectField c={c} hostName={hostName} projects={projects} projectId={projectId} choose={chooseProject}/>
    <View style={{gap:6}}>
      <Label c={c}>{tr("工作树")}</Label>
      <Select c={c} label={tr("选择工作树")} value={current?.name??(path&&!worktrees.data?path:tr("选择工作树"))} open={showWorktrees} disabled={!projectId}
        setOpen={open=>{setShowWorktrees(open);setQuery("");if(open)worktrees.refresh();}}>
        <MenuField c={c} label={tr("搜索工作树")} placeholder={tr("搜索工作树")} value={query} onChangeText={setQuery} onSubmit={()=>{}}/>
        {shown.map(worktree=><MenuItem key={worktree.path} c={c} title={worktree.name} leading="GitBranch" detail={worktree.main?tr("项目根目录"):undefined}
          note={commitDate(worktree.date)} selected={worktree===current} onPress={()=>{setShowWorktrees(false);chooseWorktree(worktree.path);}}/>)}
        {worktrees.loading&&!worktrees.data&&<MenuLabel c={c}>{tr("读取工作树中…")}</MenuLabel>}
        {!!worktrees.data&&!!list.length&&!shown.length&&<MenuLabel c={c}>{tr("没有匹配的工作树。")}</MenuLabel>}
        {!!worktrees.error&&<MenuLabel c={c} tone={c.statusDanger}>{worktrees.error}</MenuLabel>}
      </Select>
      {!projectId&&<Label c={c} muted>{tr("先选择项目。")}</Label>}
      {!!path&&!!worktrees.data&&!current&&<Text style={{color:c.statusWarning,fontSize:12}}>{tr("这个工作树已不在项目里，请重新选择。")}</Text>}
    </View>
  </>;
}
function WorktreeFields({c,plan,local,sourceChosen,branches,edit}:{
  c:Colors; plan:NonNullable<WorkNode["worktree"]>;local:boolean;sourceChosen:boolean;branches:BranchList;edit:(plan:NonNullable<WorkNode["worktree"]>)=>void;
}) {
  const {branchName,archiveOnMerge}=plan;
  return <View style={{gap:8}}>
    <BranchField c={c} plan={plan} sourceChosen={sourceChosen} branches={branches} choose={(base,baseMode)=>edit({...plan,base,baseMode,baseNode:undefined})}/>
    <Field c={c} title={tr("新分支 B")} value={branchName??""} maxLength={240} hint={tr("例如 fix/input-conflict")}
      onChange={next=>edit({...plan,branchName:next})}/>
    {local&&<ToggleRow c={c} title={tr("PR 合并后清理本地工作树")} value={!!archiveOnMerge}
      onChange={on=>edit({...plan,archiveOnMerge:on})}/>}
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
    <Label c={c}>{tr("接力节点")}</Label>
    {!!choices.length&&<Select c={c} label={tr("选择接力节点")} value={current?.name??tr("选择接力节点")} open={open} setOpen={setOpen}>
      {choices.map(candidate=><MenuItem key={candidate.id} c={c} title={candidate.name} selected={candidate.id===node.relay}
        onPress={()=>choose(candidate.id)}/>)}
    </Select>}
    {!choices.length?<Label c={c} muted>{tr("这个节点之前还没有同一主机上的任务节点。")}</Label>:
      current?<Label c={c} muted>{tr("本节点在「{name}」的工作区里继续执行。",{name:current.name})}</Label>:
      !!node.relay&&<Text style={{color:c.statusWarning,fontSize:12}}>{tr("原接力节点已不在这个节点之前，请重新选择。")}</Text>}
  </View>;
}
type WorkTab="prompt"|"deliverables"|GuidanceGroup;
/** The node's work in four tabs: what to do, what to hand in, and the limits and encouragements it works under. */
function NodeWorkTabs({c,node,hostId,edit,cwd,provider}:{c:Colors;node:WorkNode;hostId:string;edit:(n:Partial<WorkNode>)=>void;cwd?:string;provider?:string}) {
  const [tab,setTab]=useState<WorkTab>("prompt");
  const items=node.deliverables??[];
  const [compact,setCompact]=useState(false);
  const short=compact&&!chinese();
  return <View style={{gap:12}} onLayout={e=>setCompact(e.nativeEvent.layout.width<324)}>
    <Segmented<WorkTab> c={c} size="sm" grow value={tab} onChange={setTab} items={[
      {key:"prompt",title:tr("任务说明"),minWidth:56},
      {key:"deliverables",title:short?tr("交付内容@@short"):items.length?tr("交付内容 · {v}",{v:items.length}):tr("交付内容"),minWidth:short?66:items.length>9?90:82},
      {key:"constraints",title:short?tr("约束@@short"):tr("约束"),minWidth:short?44:32},
      {key:"encouragements",title:short?tr("鼓励@@short"):tr("鼓励"),minWidth:short?40:32}]}/>
    {tab==="prompt"?<Field c={c} title={tr("任务说明")} bare value={node.prompt} maxLength={14000} minHeight={140} autoGrow hint={tr("说明这个节点要完成什么")} onChange={prompt=>edit({prompt})}/>:
      tab==="deliverables"?<Deliverables key={node.id} c={c} items={items} change={deliverables=>edit({deliverables})}/>:
      <GuidanceFields key={tab} c={c} node={node} edit={edit} hostId={hostId} cwd={cwd} provider={provider} only={tab}/>}
  </View>;
}
/**
 * A node's host, workspace, and Agent Profile. 「新建工作区」 creates the node's own workspace, in a checkout it picks or in a
 * new worktree. 「沿用工作区」 runs in an existing workspace, or with 接力 in the workspace of a node before it.
 */
/**
 * A task's host, workspace and profile. In a running run the node picks among the run's hosts, and keeps its own once
 * it may have started there.
 */
export function WorkFields({c,nodes,node,hostId,run,edit,profiles:localProfiles,workspaces:localWorkspaces}:{c:Colors;nodes:readonly FlowNode[];node:WorkNode;hostId:string;
  run?:Run;edit:(n:Partial<WorkNode>)=>void;profiles:ProfileList;workspaces:WorkspaceChoice[]}) {
  const [showHosts,setShowHosts]=useState(false);
  const [,updateHosts]=useReducer((value:number)=>value+1,0);
  useEffect(()=>hostRpcSources.subscribe(()=>updateHosts()),[]);
  const hosts=useHosts();
  const remote=node.remote;
  const target=hosts.find(host=>host.serverId===remote?.hostId);
  const remoteRpc=target?.status==="online"?hostRpcSources.get(target.serverId):undefined;
  const remoteProfiles=useQuery({queryKey:["flow-native-profiles",remote?.hostId],enabled:!!remoteRpc,
    queryFn:()=>remoteRpc!(profilesRpc,{}),staleTime:15000,retry:false});
  const remoteWorkspaces=useQuery({queryKey:["flow-workspace-list",remote?.hostId],enabled:!!remoteRpc,
    queryFn:()=>remoteRpc!(catalogRpc,{}),staleTime:15000,retry:false});
  // 新建工作区 lists the projects of the node's host: 选择工作树 then the checkouts of the chosen one, 新建工作树 its branches.
  const creating=node.relay===undefined&&!node.reuse&&(remote?.mode!=="existing"||!!node.worktree);
  const picking=creating&&!node.worktree;
  const projects=useQuery({queryKey:["flow-projects",remote?.hostId??hostId],enabled:creating&&(!remote||target?.status==="online"),
    queryFn:async()=>(await getPaseoClient(remote?.hostId??hostId).projects.list()).projects,staleTime:15000,retry:false});
  const profiles=remote?{choices:remoteProfiles.data??[],loading:remoteProfiles.isFetching,error:remoteRpc?trText(remoteProfiles.error?.message):tr("请连接运行 Flow 插件的执行主机。"),
    refresh:()=>{if(remoteRpc) void remoteProfiles.refetch();}}:localProfiles;
  const workspaces=remote?remoteWorkspaces.data??[]:localWorkspaces;
  const readLocalBranches=useRpc(gitBranchesRpc);
  // A new worktree branches off a project. Nodes saved before Flow 1.6.4 name a workspace of the repository instead.
  const branchSource=node.worktree?.projectId?{projectId:node.worktree.projectId}:node.worktree&&node.workspaceId?{workspaceId:node.workspaceId}:undefined;
  const branchQuery=useQuery({queryKey:["flow-git-branches",remote?.hostId??hostId,branchSource],
    enabled:!!branchSource&&(!remote||!!remoteRpc),staleTime:15000,retry:false,
    queryFn:()=>remote?remoteRpc!(gitBranchesRpc,branchSource!):readLocalBranches(branchSource!)});
  const branches:BranchList={data:branchQuery.data,loading:branchQuery.isFetching,refresh:()=>{if(branchQuery.isEnabled)void branchQuery.refetch();},
    error:remote&&!remoteRpc?tr("连接 {v} 后可读取分支。",{v:(target?.label??remote.hostId)}):branchQuery.error?tr("读取分支失败。{message}",{message:trText(branchQuery.error.message)}):undefined};
  const hostName=remote?target?.label??remote.hostId:hosts.find(host=>host.serverId===hostId)?.label??tr("当前主机");
  const projectChoices=projects.data?.filter(project=>project.projectRootPath)
    .map(project=>({projectId:project.projectId,name:project.projectCustomName||project.projectDisplayName,root:project.projectRootPath,
      git:project.projectKind==="git"}));
  // A new worktree needs a Git project. With none on the host, the choice is greyed out.
  const noGit=!!projectChoices?.length&&projectChoices.every(project=>!project.git);
  const worktreeProject=node.worktree?.projectId??(node.worktree&&workspaces.find(w=>w.id===node.workspaceId)?.project);
  const projectList:ProjectList={data:projectChoices,loading:projects.isFetching,refresh:()=>{if(projects.isEnabled)void projects.refetch();},
    error:remote&&target?.status!=="online"?tr("连接 {v} 后可读取项目。",{v:(target?.label??remote.hostId)}):projects.error?tr("读取项目失败。{message}",{message:trText(projects.error.message)}):undefined};
  // A node saved before 选择工作树 listed checkouts names a workspace (here) or a project (on another host).
  const earlier=!remote&&!node.checkout?workspaces.find(w=>w.id===node.workspaceId):undefined;
  const pickedProject=node.checkout?.projectId??remote?.projectId??earlier?.project;
  const readLocalWorktrees=useRpc(projectWorktreesRpc);
  const worktreeQuery=useQuery({queryKey:["flow-project-worktrees",remote?.hostId??hostId,pickedProject],
    enabled:picking&&!!pickedProject&&(!remote||!!remoteRpc),staleTime:15000,retry:false,
    queryFn:()=>remote?remoteRpc!(projectWorktreesRpc,{projectId:pickedProject!}):readLocalWorktrees({projectId:pickedProject!})});
  const worktreeList:WorktreeList={data:worktreeQuery.data,loading:worktreeQuery.isFetching,refresh:()=>{if(worktreeQuery.isEnabled)void worktreeQuery.refetch();},
    error:remote&&!remoteRpc?tr("连接 {v} 后可读取工作树。",{v:(target?.label??remote.hostId)}):worktreeQuery.error?tr("读取工作树失败。{message}",{message:trText(worktreeQuery.error.message)}):undefined};
  const pickedPath=node.checkout?.path??earlier?.cwd??projectChoices?.find(project=>project.projectId===pickedProject)?.root;
  function chooseCheckout(checkout:NonNullable<WorkNode["checkout"]>) {
    if (remote) edit({remote:{hostId:remote.hostId,mode:"new"},checkout,workspaceId:""});
    else edit({checkout,workspaceId:""});
  }
  const localName=hosts.find(host=>host.serverId===hostId)?.label??tr("当前主机");
  const allowed=run&&runNodeHosts(run,node.id,hostId);
  const fixedHost=allowed?.length!==1?undefined:run?.replica?tr("这个节点或它的前驱可能已经在这台主机上开始，不能再更换主机。"):
    tr("本次运行开始时只选了这台主机。要使用其他主机，请在开始运行时选择参与主机。");
  function chooseHost(value?:string) {
    setShowHosts(false);
    if (value===remote?.hostId) return;
    edit({remote:value?{hostId:value,mode:"new"}:undefined,workspaceId:"",profileId:"",provider:undefined,worktree:undefined,reuse:undefined,relay:undefined,checkout:undefined});
  }
  const relaying=node.relay!==undefined;
  const reusing=relaying||!!node.reuse||(remote?.mode==="existing"&&!node.worktree);
  function chooseMode(mode:"new"|"reuse") {
    if ((mode==="reuse")===reusing) return;
    const cleared={reuse:undefined,relay:undefined,worktree:undefined,checkout:undefined};
    if (remote) edit({...cleared,remote:{hostId:remote.hostId,mode:mode==="reuse"?"existing":"new"},workspaceId:""});
    else edit({...cleared,...(mode==="reuse"&&{reuse:true})});
  }
  function chooseCreate(kind:"pick"|"worktree") {
    if ((kind==="worktree")===!!node.worktree) return;
    // The chosen project carries over: a Git one to 新建工作树, and back to 选择工作树 at its root.
    const carried=projectChoices?.find(project=>project.projectId===(kind==="worktree"?pickedProject:worktreeProject));
    const worktree=kind==="worktree"?{base:"",baseMode:"remote" as const,...(carried?.git&&{projectId:carried.projectId})}:undefined;
    const checkout=kind==="pick"&&carried?{projectId:carried.projectId,path:carried.root}:undefined;
    edit({...(remote&&{remote:{hostId:remote.hostId,mode:kind==="worktree"?"existing" as const:"new" as const}}),worktree,checkout,workspaceId:""});
  }
  function chooseWorktreeProject(projectId:string) {
    if (node.worktree) edit({worktree:{...node.worktree,base:node.worktree.baseMode==="remote"?node.worktree.base:"",
      baseNode:undefined,projectId},workspaceId:""});
  }
  function chooseRelay(on:boolean) {
    if (on===relaying) return;
    // On another host, 沿用 is that host's existing workspace mode.
    if (remote) edit({relay:on?"":undefined,remote:{hostId:remote.hostId,mode:"existing"},worktree:undefined,workspaceId:"",checkout:undefined});
    else edit(on?{relay:"",reuse:undefined}:{relay:undefined,reuse:true});
  }
  const workspaceField=(label:string)=><WorkspaceField c={c} label={label} workspaces={workspaces} workspaceId={node.workspaceId}
    select={workspaceId=>{if(workspaceId!==node.workspaceId)edit({workspaceId});}}/>;
  const chosen=profiles.choices.find(p=>p.id===node.profileId);
  return <>
    <NodeWorkTabs c={c} node={node} edit={edit} hostId={remote?.hostId??hostId}
      cwd={node.checkout?.path??workspaces.find(w=>w.id===node.workspaceId)?.cwd??projectChoices?.find(project=>project.projectId===node.worktree?.projectId)?.root}
      provider={chosen?.provider??(node.profileId?undefined:node.provider)}/>
    <View style={{gap:6}}>
      <Label c={c}>{tr("执行主机")}</Label>
      <Select c={c} label={tr("选择执行主机")} value={hostName} open={showHosts} setOpen={setShowHosts}>
        {(!allowed||allowed.includes(hostId))&&<MenuItem c={c} title={localName} selected={!remote} onPress={()=>chooseHost()}/>}
        {hosts.filter(host=>host.serverId!==hostId&&(!allowed||allowed.includes(host.serverId))).map(host=><MenuItem key={host.serverId} c={c} title={host.label}
          selected={remote?.hostId===host.serverId} onPress={()=>chooseHost(host.serverId)}/>)}
      </Select>
      {fixedHost&&<Label c={c} muted>{fixedHost}</Label>}
    </View>
    <View style={{gap:6}}>
      <Label c={c}>{tr("执行工作区")}</Label>
      <Segmented<"new"|"reuse"> c={c} grow value={reusing?"reuse":"new"} onChange={chooseMode}
        items={[{key:"new",title:tr("新建工作区")},{key:"reuse",title:tr("沿用工作区")}]}/>
      {reusing?<>
        <ToggleRow c={c} title={tr("接力模式")} value={relaying} onChange={chooseRelay}
          detail={tr("接本图中排在这个节点之前、同一主机上的一个节点的工作区。")}/>
        {relaying?<RelayField c={c} nodes={nodes} node={node} edit={edit}/>:workspaceField(tr("工作区"))}
      </>:<>
      <Segmented<"pick"|"worktree"> c={c} grow value={node.worktree?"worktree":"pick"} onChange={chooseCreate}
        items={[{key:"pick",title:tr("选择工作树")},{key:"worktree",title:tr("新建工作树"),disabled:!node.worktree&&noGit}]}/>
      {node.worktree?<>
        <ProjectField c={c} hostName={hostName} projects={projectList} projectId={worktreeProject} requireGit choose={chooseWorktreeProject}/>
        <WorktreeFields c={c} plan={node.worktree} local={!remote} sourceChosen={!!branchSource} branches={branches} edit={worktree=>edit({worktree})}/>
      </>:<CheckoutFields c={c} hostName={hostName} projects={projectList} projectId={pickedProject} path={pickedPath} worktrees={worktreeList}
        chooseProject={(projectId,root)=>chooseCheckout({projectId,path:root})}
        chooseWorktree={path=>{if(pickedProject)chooseCheckout({projectId:pickedProject,path});}}/>}
      </>}
    </View>
    <View style={{borderTopWidth:1,borderColor:c.border,paddingTop:12}}>
      <ProfileField key={remote?.hostId??hostId} c={c} profiles={profiles} selected={node.profileId?[node.profileId]:[]}
        choose={profileId=>edit({profileId,provider:undefined})}/>
    </View>
  </>;
}
