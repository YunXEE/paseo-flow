import type { PluginClientContext } from "@getpaseo/plugin/client";
import { devLatestRpc, devUpdateRpc } from "../shared/flow-developer";

type Host={id:string;revision:string;rpc:PluginClientContext["rpc"]};

/** Pick one immutable revision for the whole click, even if the branch moves mid-update. */
export async function alignDevHosts(hosts:readonly Host[]){
  const [source]=hosts;
  if(!source)throw Error("No development host selected");
  const target=await source.rpc(devLatestRpc,{});
  const results=await Promise.allSettled(hosts.map(async h=>{
    if(h.revision!==target.revision)await h.rpc(devUpdateRpc,target);
  }));
  return {target,failed:hosts.filter((_,i)=>results[i].status==="rejected").map(h=>h.id)};
}
