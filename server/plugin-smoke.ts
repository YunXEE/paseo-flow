// Read the live plugin through the same daemon RPCs used by the client. This check creates no Flow or Agent.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { badgesRpc,catalogRpc,listFlows,profilesRpc } from "../shared/flow";
import { changesRpc,gitAvailableRpc,historyRpc,sidebarRpc } from "../shared/changes";
import { projectModeRpc } from "../shared/project-mode";
import { monitorRpc } from "../shared/monitor";

const client=new DaemonClient({url:process.env.PASEO_URL||"ws://127.0.0.1:6767/ws",clientId:"flow-smoke",clientType:"cli",appVersion:"0.16.1",
  localCredential:async()=>(await readFile(join(process.env.PASEO_HOME||join(homedir(),".paseo"),"local-credential"),"utf8")).trim(),reconnect:{enabled:false},connectTimeoutMs:10000});
const pluginId="paseo-flow";
const rpc=(name:string,input:Record<string,unknown>)=>client.invokePluginRpc(pluginId,name,input);
try{
  await client.connect();
  const installed=await client.listPlugins();
  assert.equal(installed.find(p=>p.id===pluginId)?.status,"running");
  const bundle=(await client.getPluginCatalog()).find(p=>p.id===pluginId)?.clientBundle;
  assert(bundle&&bundle.length>100);
  assert(bundle.includes("flow-workspace-status") && !bundle.includes("sidebar-workspace-row-") && !bundle.includes('"flow-workspaces"'));
  const ws=catalogRpc.output.parse(await rpc(catalogRpc.name,{}));
  const profiles=profilesRpc.output.parse(await rpc(profilesRpc.name,{}));
  const native=(await client.getDaemonConfig()).config.agentProfiles??[];
  assert.deepEqual(profiles.map(p=>[p.id,p.name]),native.map(p=>[p.id,p.name]));
  assert(ws.length);const project=process.env.FLOW_PROJECT||ws[0].project;
  const index=listFlows.output.parse(await rpc(listFlows.name,{project}));
  const badges=badgesRpc.output.parse(await rpc(badgesRpc.name,{}));
  const cwd=process.env.CHANGES_REPO||process.cwd();
  assert.equal(await rpc(gitAvailableRpc.name,{cwd}),true);
  if(process.env.FLOW_NON_GIT)assert.equal(await rpc(gitAvailableRpc.name,{cwd:process.env.FLOW_NON_GIT}),false);
  const workspaceId=process.env.CHANGES_WORKSPACE??"";
  const mode=projectModeRpc.output.parse(await rpc(projectModeRpc.name,{cwd,workspaceId}));
  let gitHead: string|null=null,commitFiles=0;
  const request={cwd,workspaceId,scope:"repository",mode:"working"};
  if(mode.aggregateCommits){
    const changes=changesRpc.output.parse(await rpc(changesRpc.name,request));
    assert.deepEqual(changes.summaries.map(v=>v.category),["code","binary"]);
    const commit=changesRpc.output.parse(await rpc(changesRpc.name,{...request,mode:"commit",commit:changes.head,pinned:true,limit:1}));
    assert.equal(commit.selectedCommit?.hash,changes.head);
    if(commit.files.length){const h=historyRpc.output.parse(await rpc(historyRpc.name,{cwd,workspaceId,path:commit.files[0].historyPath,ref:changes.head}));assert(h.total>=1);}
    gitHead=changes.head;commitFiles=commit.totalFiles;
  }else{
    await assert.rejects(()=>rpc(changesRpc.name,request),/原生 diff|COCO\.json/);
    const sidebar=sidebarRpc.output.parse(await rpc(sidebarRpc.name,{items:[{id:workspaceId,name:"",cwd}]}));
    assert.equal(sidebar.items.length,0);
  }
  const host=process.platform==="win32"?monitorRpc.output.parse(await rpc(monitorRpc.name,{})).host:null;
  if(host)assert(host.memoryTotal>0 && host.processCount>0 && host.sampledAt>Date.now()-60000);
  const absent=await client.fetchAgent(randomUUID()).catch((e:Error)=>String(e.message));
  console.log(JSON.stringify({plugin:"running",clientBytes:bundle.length,workspaceCount:ws.filter(w=>w.project===project).length,workspaces:ws.filter(w=>w.project===project).map(w=>w.name),
    nativeProfiles:profiles.length,savedFlows:index.drawings.length,runs:index.runs.length,agentBadges:badges.length,
    diffMode:mode.aggregateCommits?"aggregate":"native",gitHead,commitFiles,host:host&&{name:host.hostname,cpu:host.cpu,gpus:host.gpus.length,processCount:host.processCount,memoryTotal:host.memoryTotal},absentAgentResponse:absent===null?"null":typeof absent==="string"?absent:"record"},null,2));
}finally{await client.close();}
