import type { ExternalDelivery, GitHubSource } from "../shared/external-webhook";
import type { FlowNode, WebhookReply } from "../shared/flow";
import { evaluateWebhook } from "./flow-webhook";
import type { GitHubCheck } from "./flow-github";

export type HookNode = Extract<FlowNode, {kind:"webhook"}>;
export type ReadCheck = (source: GitHubSource) => Promise<GitHubCheck>;

export async function decideExternal(node: HookNode, delivery: ExternalDelivery, readCheck: ReadCheck): Promise<WebhookReply | undefined> {
  const source = node.source, incoming = delivery.source, event = delivery.event;
  if (source?.kind === "custom" && incoming.kind === "custom" && source.topic === incoming.topic && event.kind === "custom") {
    return evaluateWebhook(node.event, event.value, source.topic);
  }
  if (source?.kind !== "github" || incoming.kind !== "github" || source.repo.toLowerCase() !== incoming.repo.toLowerCase()) return;
  const label = "GitHub · " + source.repo;
  if (event.kind === "comment") {
    const actor = source.actor || source.repo.split("/")[0];
    if (source.runId || source.pr !== event.pr || event.login.toLowerCase() !== actor.toLowerCase()) return;
    return evaluateWebhook(node.event, {type:"comment", body:event.body}, label + " #" + source.pr + " · " + event.login);
  }
  if (event.kind !== "check" || node.event === "comment" || event.result === "pending") return;
  if (source.runId) {
    if (!event.workflow || source.runId !== event.runId) return;
  } else {
    if (event.workflow || event.name !== source.check || (event.prs.length && !event.prs.includes(source.pr))) return;
    // A rerun and a newer PR head can both have exactly the same check name.
    const current = await readCheck(source);
    if (current.sha !== event.sha || current.id !== event.checkId || current.result !== event.result) return;
  }
  const target = source.runId ? "Actions #" + source.runId : "PR #" + source.pr;
  return evaluateWebhook(node.event, {type:"check",result:event.result}, label + " · " + target + " · " + event.name + " · " + event.sha.slice(0,8));
}
