import type { PaseoAgentConfig, PaseoApi } from "@getpaseo/client";
import type { LaunchProfile, ProfileChoice, WorkNode } from "../shared/flow";

type HostProfile = NonNullable<Awaited<ReturnType<PaseoApi["config"]["get"]>>["config"]["agentProfiles"]>[number];

function summary({id,name,provider,model,modeId,thinkingOptionId}:HostProfile):ProfileChoice {
  return {id,name,provider,model,modeId,thinkingOptionId};
}
export async function profileChoices(api:PaseoApi) {
  const {config}=await api.config.get();
  return (config.agentProfiles??[]).map(summary);
}
async function defaultModel(api:PaseoApi,provider:string,cwd:string) {
  const response=await api.providers.listModels(provider,{cwd});
  const selectable=response.models?.filter(m=>m.isSelectable!==false)??[];
  const model=selectable.find(m=>m.isDefault)??(selectable.length===1?selectable[0]:undefined);
  if(!model)throw Error(response.error || "Paseo 未提供 "+provider+" 的默认模型，请在 Agent Profile 中选择模型");
  return model.id;
}
export async function snapshotProfiles(api:PaseoApi,nodes:WorkNode[],cwd:string):Promise<LaunchProfile[]> {
  const {config}=await api.config.get();
  const profiles=new Map((config.agentProfiles??[]).map(p=>[p.id,p]));
  const result=new Map<string,LaunchProfile>();
  for(const node of nodes) {
    const p=node.profileId && profiles.get(node.profileId);
    if(!p)throw Error("「"+node.name+"」引用的 Agent Profile 已移除，请重新选择后运行");
    if(result.has(p.id))continue;
    const model=p.model || await defaultModel(api,p.provider,cwd);
    const options=p.featureValues || p.options ? {...p.featureValues,...p.options}:undefined;
    result.set(p.id,{...summary(p),model,options});
  }
  return [...result.values()];
}
export async function launchConfig(api:PaseoApi,profiles:LaunchProfile[]|undefined,node:WorkNode,cwd:string):Promise<PaseoAgentConfig> {
  const p=profiles?.find(v=>v.id===node.profileId);
  if(p)return {provider:p.provider+"/"+p.model,modeId:p.modeId,thinkingOptionId:p.thinkingOptionId,options:p.options};
  // Runs saved by the old editor must still be able to hand off to their next node.
  if(!profiles && !node.profileId && node.provider){
    const provider=node.provider;
    return {provider:provider.includes("/")?provider:provider+"/"+await defaultModel(api,provider,cwd)};
  }
  throw Error("此节点缺少本轮的 Agent Profile 配置");
}
