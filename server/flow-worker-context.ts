import type { Run } from "../shared/flow";
import type { RemoteJob } from "../shared/flow-remote";
import { addressedTo } from "./flow-collaboration";
import { append } from "./flow-engine";

function unrecordedNativeDeliveries(run: Run, job: RemoteJob) {
  const state = run.states[job.node];
  if (!state || state.archived || state.agentId !== job.agent || !job.nativeDelivered?.length) return [];
  const accepted = new Set(job.nativeDelivered);
  return run.messages.filter(message =>
    message.originSeq !== undefined && accepted.has(message.originSeq) && addressedTo(message, job.node) &&
    message.deliveredTo?.[job.node] !== state.visit);
}

export function hasUnrecordedNativeDelivery(run: Run, job: RemoteJob) {
  return unrecordedNativeDeliveries(run, job).length > 0;
}

export function appendWorkerContext(run: Run, job: RemoteJob) {
  const after = run.remoteContextSeq ?? 0;
  for (const entry of job.context) {
    if (entry.seq <= after) continue;
    const actor = entry.actor ?? "agent";
    append(run, actor, entry.by, entry.text, null, entry.seq);
    const message = run.messages[run.messages.length - 1];
    const target = entry.nativeTarget ?? entry.target;
    if (target) message.target = target;
    if (entry.nativeTarget) message.originRoutesMention = true;
    if (actor === "agent" && entry.sourceAgentId) {
      message.sourceAgentId = entry.sourceAgentId;
      if (entry.sourceAgentServerId) message.sourceAgentServerId = entry.sourceAgentServerId;
    }
  }
  run.remoteContextSeq = Math.max(after, job.contextThrough ?? job.context.at(-1)?.seq ?? 0);
  const state = run.states[job.node];
  for (const message of unrecordedNativeDeliveries(run, job)) {
    (message.deliveredTo ??= {})[job.node] = state.visit;
    state.delivery = Math.max(state.delivery, message.seq);
    if (message.seq <= (state.closedThrough ?? 0)) continue;
    state.replyTo = Math.max(state.replyTo ?? 0, message.seq);
    if (state.phase === "waiting" && message.actor === "user" && message.target === job.node) {
      state.phase = "running";
      state.reason = "";
      delete state.pendingSubmission;
    }
    state.lastInteractionAt = new Date().toISOString();
    delete state.remindedAt;
  }
}
