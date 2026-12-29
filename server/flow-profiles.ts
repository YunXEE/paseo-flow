import type { PaseoAgentConfig, PaseoApi } from "./paseo-types";
import type { LaunchProfile, ProfileChoice, WorkNode } from "../shared/flow";

type HostProfile = NonNullable<Awaited<ReturnType<PaseoApi["config"]["get"]>>["config"]["agentProfiles"]>[number];

function summary({id,name,provider,model,modeId,thinkingOptionId,icon,color}:HostProfile):ProfileChoice {
  return {id,name,provider,model,modeId,thinkingOptionId,
    ...(icon&&icon.length<=64&&{icon}),...(color&&color.length<=32&&{color})};
}
export async function profileChoices(api:PaseoApi) {
  const {config}=await api.config.get();
  return (config.agentProfiles??[]).map(summary);
}
export async function defaultModel(api:PaseoApi,provider:string,cwd:string) {
  const response=await api.providers.listModels(provider,{cwd});
  const selectable=response.models?.filter(m=>m.isSelectable!==false)??[];
  const model=selectable.find(m=>m.isDefault)??(selectable.length===1?selectable[0]:undefined);
  if(!model)throw Error(response.error || "Paseo 未提供 "+provider+" 的默认模型，请在 Agent Profile 中选择模型");
  return model.id;
}
export function findLaunchProfile(profiles:LaunchProfile[]|undefined,node:WorkNode,allowLegacy=true) {
  return profiles?.find(p=>p.id===node.profileId && p.workspaceId===node.workspaceId)
    ?? (allowLegacy ? profiles?.find(p=>p.id===node.profileId && p.workspaceId===undefined) : undefined);
}

/** What a session made from a profile starts with. A profile without a model gets its provider's default. */
export async function launchProfile(api:PaseoApi,profile:HostProfile,cwd:string,workspaceId?:string):Promise<LaunchProfile> {
  const model=profile.model || await defaultModel(api,profile.provider,cwd);
  const options=profile.featureValues || profile.options ? {...profile.featureValues,...profile.options}:undefined;
  const systemPrompt = typeof profile.systemPrompt === "string" ? profile.systemPrompt : undefined;
  return {...summary(profile),workspaceId,model,options,systemPrompt};
}
export function profileConfig(p:LaunchProfile):PaseoAgentConfig {
  return {provider:p.provider+"/"+p.model,modeId:p.modeId,thinkingOptionId:p.thinkingOptionId,options:p.options,
    ...(p.systemPrompt !== undefined && {systemPrompt:p.systemPrompt})};
}

export async function snapshotProfiles(api:PaseoApi,nodes:WorkNode[],directories:ReadonlyMap<string,string>):Promise<LaunchProfile[]> {
  const {config}=await api.config.get();
  const profiles=new Map((config.agentProfiles??[]).map(p=>[p.id,p]));
  const result=new Map<string,LaunchProfile>();
  for(const node of nodes) {
    const p=node.profileId && profiles.get(node.profileId);
    if(!p)throw Error("「"+node.name+"」引用的 Agent Profile 已移除，请重新选择后运行");
    const key=JSON.stringify([p.id,node.workspaceId]);
    if(result.has(key))continue;
    const cwd=directories.get(node.workspaceId);
    if(!cwd)throw Error("找不到「"+node.name+"」的 Workspace 目录");
    result.set(key,await launchProfile(api,p,cwd,node.workspaceId));
  }
  return [...result.values()];
}
export async function launchConfig(api:PaseoApi,profiles:LaunchProfile[]|undefined,node:WorkNode,cwd:string):Promise<PaseoAgentConfig> {
  const p=findLaunchProfile(profiles,node);
  if(p)return profileConfig(p);
  // Runs saved by the old editor must still be able to hand off to their next node.
  if(!node.profileId && node.provider){
    const provider=node.provider;
    return {provider:provider.includes("/")?provider:provider+"/"+await defaultModel(api,provider,cwd)};
  }
  throw Error("此节点缺少本轮的 Agent Profile 配置");
}
