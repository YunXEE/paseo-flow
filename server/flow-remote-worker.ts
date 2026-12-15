import { createHash } from "node:crypto";
import type { PaseoApi } from "./paseo-types";
import type { RemoteArchive, RemoteJob, RemoteResult } from "../shared/flow-remote";
import type { Run } from "../shared/flow";
import { workspaceTitle } from "../shared/flow-title";
import { readArtifact } from "./flow-artifacts";
import { FlowRuntime } from "./flow-runtime";
import { FlowStore } from "./flow-store";

function stableKey(...segments: Array<string | number>) {
  return createHash("sha256").update(JSON.stringify(segments)).digest("hex");
}

export class RemoteFlowWorker {
  readonly flow: FlowRuntime;
  private readonly starting = new Map<string, Promise<string>>();

  constructor(file: string) {
    this.flow = new FlowRuntime(new FlowStore(file));
  }

  async execute(job: RemoteJob, api: PaseoApi): Promise<RemoteResult> {
    const {self}=await api.hosts.list();
    if (self.serverId !== job.target.hostId || self.serverId === job.origin) throw Error("执行主机与 Flow 节点配置不符");
    if (job.task.kind !== "agent" || job.task.id !== job.node || job.task.remote?.hostId !== job.target.hostId ||
        job.task.remote.mode !== job.target.mode || job.task.remote.projectId !== job.target.projectId) throw Error("远端任务与原节点配置不符");
    const key=stableKey(job.origin,job.run,job.node,job.visit);
    this.flow.attach(api);
    let promise=this.starting.get(key);
    if (!promise) {
      const existing=this.flow.store.current.runs.find(run=>run.launchKey===key);
      if (existing) {
        if (!existing.remoteSource) {
          const node=existing.graph.nodes.find(node=>node.id===job.node);
          const createdWorkspace=job.target.mode==="new" && node?.kind==="agent" ? node.workspaceId : undefined;
          this.flow.store.update(existing.id,run=>{run.remoteSource={host:job.origin,run:job.run,createdWorkspace};});
        }
        await this.flow.syncWorkerContext(existing.id,job);
        return this.result(this.flow.store.run(existing.id),job);
      }
      promise=this.start(job,key,api);
      this.starting.set(key,promise);
    }
    try {
      const runId=await promise;
      await this.flow.syncWorkerContext(runId,job);
      return this.result(this.flow.store.run(runId),job);
    } catch (e) {
      return {phase:"blocked",reason:e instanceof Error ? e.message : String(e)};
    } finally {
      if (this.starting.get(key)===promise) this.starting.delete(key);
    }
  }

  private async start(job: RemoteJob, key: string, api: PaseoApi) {
    if (job.task.kind !== "agent") throw Error("远端任务必须为 Agent 节点");
    let workspaceId=job.task.workspaceId;
    const projectId=job.target.projectId;
    if (projectId) {
      const {projects}=await api.projects.list();
      const project=projects.find(project=>project.projectId===projectId);
      if (!project?.projectRootPath) throw Error("执行主机找不到选择的项目");
      const workspace=await api.workspaces.create({
        title:workspaceTitle(job.task.name),
        source:{kind:"directory",path:project.projectRootPath,projectId},
        idempotencyKey:stableKey(job.origin,job.run,job.node,"workspace"),
      });
      workspaceId=workspace.id;
    }
    const old=this.flow.store.current.drawings.find(graph=>graph.id===key);
    const graph=this.flow.save({
      id:key,name:job.name,revision:old?.revision??0,entry:job.node,
      nodes:[{...job.task,remote:undefined,workspaceId,next:[]}],
    });
    return this.flow.start(graph.id,graph.revision,key,{agent:job.agent,job,
      source:{host:job.origin,run:job.run,createdWorkspace:projectId ? workspaceId : undefined,
        members:job.members,memberSessionsKnown:job.memberSessionsKnown,
        neighborhood:job.neighborhood,humanSuccessors:job.humanSuccessors}});
  }

  private result(run: Run, job: RemoteJob): RemoteResult {
    const state=run.states[job.node];
    const node=run.graph.nodes.find(node=>node.id===job.node);
    if (node?.kind!=="agent" || state?.agentId!==job.agent) throw Error("执行记录与本轮远端会话不符");
    const binding={workerRun:run.id,workspaceId:state.workspaceId??node.workspaceId};
    const chat=run.messages.filter(message=>message.actor==="agent"&&message.node===job.node&&message.originSeq===undefined&&message.seq>job.after)
      .map(({seq,by,text,target,nativeRecipients,replyTo})=>({seq,by,text,target,nativeRecipients,
        replyTo:replyTo===undefined?undefined:run.messages.find(m=>m.seq===replyTo)?.originSeq}));
    const pending=new Set(run.remoteSource?.pendingDecisionIds);
    const decisions=(run.decisions??[]).filter(d=>pending.has(d.id)).map(d=>{
      const original=run.messages.find(m=>m.seq===d.sourceSeq && m.actor==="user")?.originSeq;
      if(!original)throw Error("远端决策缺少原群用户消息");
      return {...d,sourceSeq:original,visit:job.visit};
    });
    const progress={contextSeq:run.remoteContextSeq,resultSeq:run.messages.length,archived:state.archived,decisions,
      replyTo:run.messages.find(m=>m.seq===state.replyTo)?.originSeq,chat};
    if (chat.length>64) return {phase:"running",binding,turns:state.turns,...progress,chat:chat.slice(0,64)};
    if (state.phase==="done") return {
      phase:"done",binding,summary:state.result,turns:state.turns,confirmedSubmission:run.remoteSource?.confirmedSubmission,...progress,
      receipts:state.receipts,commits:state.commits,artifacts:state.artifacts,
    };
    if (state.phase==="waiting") return {phase:"waiting",binding,turns:state.turns,reason:state.reason,
      pendingSubmission:state.pendingSubmission && {...state.pendingSubmission,visit:job.visit},...progress};
    if (state.phase==="blocked") return {phase:"blocked",binding,reason:state.reason,requiredAction:state.requiredAction,...progress};
    return {phase:"running",binding,turns:state.turns,...progress};
  }

  artifact(run: string, sha: string, offset: number) {
    const artifact=Object.values(this.flow.store.run(run).states).flatMap(state=>[...state.artifacts,...(state.pendingSubmission?.artifacts??[])]).find(value=>value.sha===sha);
    if (!artifact) throw Error("预览不属于远端节点");
    return readArtifact(this.flow.store.evidenceDirectory,artifact,offset);
  }

  async archive(remote: RemoteArchive, api: PaseoApi) {
    const {self}=await api.hosts.list();
    if (self.serverId!==remote.hostId || self.serverId===remote.identity.origin) throw Error("归档请求的执行主机不符");
    const {origin,run,node,visit,agent}=remote.identity;
    const worker=this.flow.store.run(remote.workerRun);
    const state=worker.states[node];
    if (worker.launchKey!==stableKey(origin,run,node,visit) || state?.agentId!==agent || state.phase!=="done")
      throw Error("归档请求与远端交付记录不符");
    this.flow.attach(api);
    if (state.archived) return true;
    await this.flow.markViewed(worker.id,node,state.visit);
    await this.flow.archiveNode(worker.id,node,state.visit);
    return this.flow.store.run(worker.id).states[node].archived;
  }
}
