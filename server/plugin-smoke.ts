// Read the live plugin through the same daemon RPCs used by the client. This check creates no Flow or Agent.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { badgesRpc,catalogRpc,listFlows } from "../shared/flow";
import { changesRpc,gitAvailableRpc,historyRpc } from "../shared/changes";
import { boardGetRpc } from "../shared/board";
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
  const ws=catalogRpc.output.parse(await rpc(catalogRpc.name,{}));
  assert(ws.length);const project=process.env.FLOW_PROJECT||ws[0].project;
  const index=listFlows.output.parse(await rpc(listFlows.name,{project}));
  const badges=badgesRpc.output.parse(await rpc(badgesRpc.name,{}));
  const board=boardGetRpc.output.parse(await rpc(boardGetRpc.name,{}));
  const disk=JSON.parse(await readFile(join(board.git.repoPath,board.git.dataPath),"utf8"));
  assert.deepEqual(board.board.systems.map(x=>x.id),disk.systems.map((x:{id:string})=>x.id));
  assert.deepEqual(board.board.edges,disk.edges||[]);
  if(installed.some(p=>p.id==="system-board"&&p.status==="running")){
    const previous=boardGetRpc.output.parse(await client.invokePluginRpc("system-board",boardGetRpc.name,{}));
    assert.equal(board.revision,previous.revision);assert.deepEqual(previous.board,board.board);
  }
  const cwd=process.env.CHANGES_REPO||process.cwd();
  assert.equal(await rpc(gitAvailableRpc.name,{cwd}),true);
  if(process.env.FLOW_NON_GIT)assert.equal(await rpc(gitAvailableRpc.name,{cwd:process.env.FLOW_NON_GIT}),false);
  const changes=changesRpc.output.parse(await rpc(changesRpc.name,{cwd,scope:"repository",mode:"working"}));
  assert.deepEqual(changes.summaries.map(v=>v.category),["code","binary"]);
  const commit=changesRpc.output.parse(await rpc(changesRpc.name,{cwd,scope:"repository",mode:"commit",commit:changes.head,pinned:true,limit:1}));
  assert.equal(commit.selectedCommit?.hash,changes.head);
  if(commit.files.length){const h=historyRpc.output.parse(await rpc(historyRpc.name,{cwd,path:commit.files[0].historyPath,ref:changes.head}));assert(h.total>=1);}
  const host=process.platform==="win32"?monitorRpc.output.parse(await rpc(monitorRpc.name,{})).host:null;
  if(host)assert(host.memoryTotal>0 && host.processCount>0 && host.sampledAt>Date.now()-60000);
  const absent=await client.fetchAgent(randomUUID()).catch((e:Error)=>String(e.message));
  console.log(JSON.stringify({plugin:"running",clientBytes:bundle.length,workspaceCount:ws.filter(w=>w.project===project).length,workspaces:ws.filter(w=>w.project===project).map(w=>w.name),
    savedFlows:index.drawings.length,runs:index.runs.length,agentBadges:badges.length,
    boardSystems:board.board.systems.length,boardEdges:board.board.edges.length,boardRevision:board.revision,boardHead:board.git.head,boardDirty:board.git.dirty,
    gitHead:changes.head,commitFiles:commit.totalFiles,host:host&&{name:host.hostname,cpu:host.cpu,gpus:host.gpus.length,processCount:host.processCount,memoryTotal:host.memoryTotal},absentAgentResponse:absent===null?"null":typeof absent==="string"?absent:"record"},null,2));
}finally{await client.close();}
