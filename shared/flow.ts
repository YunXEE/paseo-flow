import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { repoPattern, validateWebhookSource, webhookSourceSchema } from "./external-webhook";
import { flowOptionsSchema } from "./flow-settings";
import { navigatorStateSchema, navigatorStatuses } from "./flow-navigator";

const id = z.string().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/);
export const flowChanged = defineSubscription({
  name: "flow.changed", input: z.object({}), event: z.object({run:id.optional(),worker:z.boolean().optional()}),
});
export const broadcastTarget = "@all";
export const chatTargetSchema = z.union([id,z.literal(broadcastTarget)]);
const coordinate = z.number().int().min(-1_000_000).max(1_000_000);
const common = { id, name: z.string().trim().min(1).max(100), x: coordinate, y: coordinate };
const suffixes=z.array(z.string().min(1).max(64)).max(64).optional();
export const deliveryCheckSchema=z.discriminatedUnion("type",[
  z.object({type:z.literal("file"),extensions:suffixes,text:z.boolean().optional()}).strict(),
  z.object({type:z.literal("url"),extensions:suffixes}).strict(),
  z.object({type:z.literal("github-pr")}).strict(),
  z.object({type:z.literal("github-actions"),repo:z.string().trim().max(140),workflow:z.string().trim().max(256),
    jobs:z.array(z.string().trim().min(1).max(256)).max(100)}).strict(),
  z.object({type:z.literal("commit"),paths:z.array(z.string().trim().min(1).max(512)).max(64).optional()}).strict(),
  z.object({type:z.literal("command"),program:z.string().max(512),args:z.array(z.string().max(2048)).max(64).default([])}).strict(),
]);
export type DeliveryCheck=z.infer<typeof deliveryCheckSchema>;
/** A repository-relative folder or file a delivered commit may touch. */
export function scopePath(raw:string) {
  const path=raw.trim().replaceAll("\\","/").replace(/^(\.\/)+/,"").replace(/\/{2,}/g,"/").replace(/\/+$/,"");
  if(/[*?[\]]/.test(path))throw Error("允许路径不支持通配符："+raw);
  if(!path||path.startsWith("/")||/^[a-z]:/i.test(path)||path.split("/").some(part=>part==="."||part===".."))
    throw Error("允许路径须为仓库内的相对路径："+raw);
  return path;
}
/** Unity keeps a folder's or file's .meta beside it, so an allowed entry also allows `<entry>.meta`. */
export function inCommitScope(path:string,scope:readonly string[]) {
  return scope.some(entry=>path===entry||path===entry+".meta"||path.startsWith(entry+"/"));
}
/** The union scope for commits reported outside a commit deliverable; null when any commit deliverable is unrestricted. */
export function nodeCommitScope(items:readonly DeliveryItem[]|undefined) {
  const checks=(items??[]).flatMap(item=>item.check?.type==="commit"?[item.check]:[]);
  if(!checks.length||checks.some(check=>!check.paths?.length))return null;
  return [...new Set(checks.flatMap(check=>check.paths!.map(scopePath)))];
}
export const checkLabels={file:"本地文件",url:"网页链接","github-pr":"GitHub PR 链接","github-actions":"GitHub Actions",commit:"Git Commit",command:"命令行"} as const;
export const newItemId=()=>"item-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,11);
export const deliveryItemSchema = z.object({ id:id.default(newItemId), name:z.string().max(160), des:z.string().max(4000).default(""),
  check:deliveryCheckSchema.optional(), criteria:z.array(z.string().trim().min(1).max(1000)).max(16).optional(),
  manualReview:z.boolean().optional() }).strict();
export type DeliveryItem = z.infer<typeof deliveryItemSchema>;
const proof=z.array(z.string().trim().min(1).max(2000)).max(16);
export const submittedItemSchema = z.object({ itemId:id, value:z.string().trim().min(1).max(8000), evidence:proof.optional() });
export type SubmittedItem = z.infer<typeof submittedItemSchema>;
export const maintainerRequestText = z.string({error:"请用一句话写明需要用户做什么"})
  .trim().min(1,"请写明需要用户做什么").max(4000,"说明最多 4000 字")
  .regex(/^[^\r\n\u2028\u2029]+$/u,"请将给用户的说明单独写成一行");
const decisionText = z.string().trim().min(1).max(2000).regex(/^[^\r\n]+$/, "每条决策请单独写一行");
export const decisionClaimSchema = z.object({text:decisionText, sourceSeq:z.number().int().positive()}).strict();
export type DecisionClaim = z.infer<typeof decisionClaimSchema>;
export const decisionSchema = z.object({
  id, text:decisionText, node:id.nullable(), agent:z.string().nullable(), visit:z.number().int().positive().optional(),
  sourceSeq:z.number().int().positive().optional(), at:z.string(), updatedAt:z.string().optional(),
});
export type FlowDecision = z.infer<typeof decisionSchema>;
export const sourceSchema=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("snapshot"),sha:z.string().regex(/^[a-f0-9]{64}$/)}),
  z.object({kind:z.literal("git"),commit:z.string().regex(/^[a-f0-9]{40,64}$/),path:z.string(),blob:z.string()}),
  z.object({kind:z.literal("lfs"),oid:z.string().regex(/^[a-f0-9]{64}$/),size:z.number().int().nonnegative(),path:z.string(),commit:z.string().optional()})
]);
export type DeliverySource=z.infer<typeof sourceSchema>;
export const receiptSchema = z.object({ itemId:id, ci:z.object({sha:z.string(),attempt:z.number().int().positive(),jobs:z.array(z.string())}).optional(), evidence:proof.optional(), source:sourceSchema.optional(), visit:z.number().int(), value:z.string(), sha256:z.string().optional(), bytes:z.number().optional() });
export type Receipt = z.infer<typeof receiptSchema>;
// `icon` and `color` are the Paseo profile's own icon key and identity color name, shown beside its agents.
const profileChoiceSchema = z.object({ id:z.string(), name:z.string(), provider:z.string(), model:z.string().optional(),
  modeId:z.string().optional(), thinkingOptionId:z.string().optional(), icon:z.string().max(64).optional(), color:z.string().max(32).optional() });
export type ProfileChoice = z.infer<typeof profileChoiceSchema>;
// Only the reference and the author's note belong to a template. Resolve the profile on the execution host.
export const suggestedSubagentsSchema = z.array(z.object({
  profileId: z.string().min(1).max(256), purpose: z.string().max(2000).optional(),
}).strict()).refine(items => new Set(items.map(item => item.profileId)).size === items.length,
  "同一项建议子代理不能重复添加");
export type SuggestedSubagent = z.infer<typeof suggestedSubagentsSchema>[number];
const publicLaunchProfileSchema = profileChoiceSchema.extend({ workspaceId:z.string().optional(), model:z.string(), options:z.record(z.string(),z.unknown()).optional() });
const launchProfileSchema = publicLaunchProfileSchema.extend({ systemPrompt:z.string().optional() });
export type LaunchProfile = z.infer<typeof launchProfileSchema>;
export const maxGuidanceItems = 64;
export const guidanceValueLimits = {text:4000, skill:240} as const;
const guidanceItemSchema = z.discriminatedUnion("kind", [
  z.object({kind:z.literal("text"), value:z.string().max(guidanceValueLimits.text)}).strict(),
  z.object({kind:z.literal("skill"), value:z.string().max(guidanceValueLimits.skill)}).strict(),
]);
export type NodeGuidance = z.infer<typeof guidanceItemSchema>;
const guidanceList = z.array(guidanceItemSchema).max(maxGuidanceItems).optional();

/** The old single Skill is a required instruction. Required items take precedence over suggestions. */
export function readNodeGuidance(node: {skill?:string; constraints?:NodeGuidance[]; encouragements?:NodeGuidance[]}) {
  const seen = new Set<string>();
  function unique(items: NodeGuidance[]) {
    const result: NodeGuidance[] = [];
    for (const item of items) {
      const value = item.value.trim();
      const key = item.kind + ":" + value;
      if (!value || seen.has(key)) continue;
      seen.add(key);
      result.push({kind:item.kind, value});
    }
    return result;
  }
  const required: NodeGuidance[] = node.skill ? [{kind:"skill", value:node.skill}] : [];
  const constraints = unique(required.concat(node.constraints ?? []));
  return {constraints, encouragements:unique(node.encouragements ?? [])};
}

// Older drawings and in-flight runs contain only provider. New drawings bind a native profile ID.
const joinSchema = z.enum(["any", "all"]);
export const remotePlacementSchema = z.object({
  hostId: z.string().min(1).max(160),
  mode: z.enum(["existing","new"]),
  projectId: z.string().min(1).max(160).optional(),
}).strict();
const workFields = { name:common.name, kind: z.literal("agent"), workspaceId: z.string().max(160), provider: z.string().max(180).optional(),
  remote: remotePlacementSchema.optional(),
  // Read older templates and run snapshots with their retired worktree fields.
  // 新建工作树 branches off `projectId`'s repository on the node's host. Nodes saved before Flow 1.6.4 name a workspace of it in workspaceId.
  // Typed names are resolved against the remote at launch. Older explicit branch picks keep their meaning.
  // baseNode is read only so saved drafts from the short-lived node picker can be edited.
  worktree:z.object({base:z.string().trim().max(240), baseMode:z.literal("remote").optional(), baseNode:id.optional(), createFrom:z.string().trim().max(240).optional(),
    branchName:z.string().trim().max(240).optional(), branchMode:z.literal("exact").optional(),
    archiveOnMerge:z.boolean().optional(), projectId:z.string().min(1).max(160).optional()}).strict().optional(),
  // 沿用工作区: run in the chosen workspace itself. Without it, Flow creates a new workspace in that workspace's checkout.
  reuse:z.boolean().optional(),
  // 接力: run in the workspace of this upstream agent node. An empty string means relay is on and no node is chosen yet.
  relay:z.union([id,z.literal("")]).optional(),
  // 新建工作区 › 选择工作树: Flow creates the node's workspace in this checkout of a project on the node's host.
  checkout:z.object({projectId:z.string().min(1).max(160), path:z.string().min(1).max(1024)}).strict().optional(),
  profileId:z.string().optional(), deliverables:z.array(deliveryItemSchema).max(64).optional(), allowMentionAll:z.boolean().optional(),
  encourageSubagents:z.boolean().optional(),
  prompt: z.string().max(14000), skill: z.string().max(guidanceValueLimits.skill).default(""), join: joinSchema,
};
const guidanceFields = {constraints:guidanceList, encouragements:guidanceList};
const workSchema = z.object({ ...common, ...workFields, next:z.array(id).max(64), ...guidanceFields }).refine(node => !node.skill || (node.constraints?.length ?? 0) < maxGuidanceItems || readNodeGuidance(node).constraints.length <= maxGuidanceItems,
  {path:["constraints"], message:"含旧 Skill 在内每个节点最多可有 64 条约束"});
const decision = {
  ...common, yes: id.nullable(), no: id.nullable(), join: joinSchema.optional(),
  parallel: z.object({ yes: z.array(id).max(63).optional(), no: z.array(id).max(63).optional() }).optional(),
};
const webhookMode = z.enum(["check", "comment", "either"]);
export type WebhookMode = z.infer<typeof webhookMode>;
export const webhookModeNames = { check: "测试结果", comment: "评论", either: "测试结果或评论" } as const;
export const localWebhookEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("check"), result: z.enum(["success", "failure", "pending"]) }).strict(),
  z.object({ type: z.literal("comment"), body: z.string().trim().min(1).max(500) }).strict(),
]);
export type LocalWebhookEvent = z.infer<typeof localWebhookEventSchema>;
export const webhookReplySchema = z.object({ result: z.enum(["yes", "no", "ignored"]), detail: z.string(), nextNode:z.string().nullable().optional() });
export type WebhookReply = z.infer<typeof webhookReplySchema>;
const decisionSettings = {name:common.name, join:decision.join};
const humanSettings = {...decisionSettings, kind:z.literal("human")};
const pullRequestSettings = z.object({node:id.optional(), item:id.optional(), autoMerge:z.boolean()}).strict();
const webhookSettings = {...decisionSettings, kind:z.literal("webhook"), event:webhookMode,
  source:webhookSourceSchema.optional(), pullRequest:pullRequestSettings.optional()};
const nodeSettingsSchema = z.discriminatedUnion("kind", [
  z.object({...workFields,...guidanceFields}).strict(), z.object(humanSettings).strict(), z.object(webhookSettings).strict(),
]);
export type NodeSettings = z.infer<typeof nodeSettingsSchema>;
export const nodeSchema = z.discriminatedUnion("kind", [
  workSchema, z.object({...decision, ...humanSettings}), z.object({...decision, ...webhookSettings}),
]);
export type FlowNode = z.infer<typeof nodeSchema>;
export type WorkNode = z.infer<typeof workSchema>;
export function canMentionAll(node?: Pick<WorkNode,"allowMentionAll">): boolean {
  return !!node && node.allowMentionAll !== false;
}
export function normalizeNodeGuidance(node: FlowNode): FlowNode {
  if (node.kind !== "agent" || (!node.skill && !node.constraints && !node.encouragements)) return node;
  const {constraints, encouragements} = readNodeGuidance(node);
  const normalized = {...node, skill:""};
  delete normalized.constraints;
  delete normalized.encouragements;
  if (constraints.length) normalized.constraints = constraints;
  if (encouragements.length) normalized.encouragements = encouragements;
  return normalized;
}
export function runNodeSettings(node: FlowNode): NodeSettings {
  const {id, x, y, ...fields} = normalizeNodeGuidance(node);
  if (fields.kind === "agent") {
    const {next, ...settings} = fields;
    return settings;
  }
  const {yes, no, parallel, ...settings} = fields;
  return settings;
}

export function sameNodeSettings(a: NodeSettings, b: NodeSettings): boolean {
  // Object order varies across saved snapshots. Leave draft text intact until Apply validates it.
  function orderedFields(_key: string, value: unknown) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const object = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(object).sort().map(key => [key,object[key]]));
  }
  return JSON.stringify(a,orderedFields) === JSON.stringify(b,orderedFields);
}

export function replaceRunNodeSettings(node: FlowNode, settings: NodeSettings): FlowNode {
  const position = {id:node.id, x:node.x, y:node.y};
  if (settings.kind === "agent" && node.kind === "agent") return {...settings, ...position, next:node.next};
  if (settings.kind !== "agent" && node.kind !== "agent" && settings.kind === node.kind)
    return {...settings, ...position, yes:node.yes, no:node.no, ...(node.parallel && {parallel:node.parallel})};
  throw Error("不能更改已有节点的类型");
}

export const maxFlowNodes = 100;
const outputSchema = z.enum(["next", "yes", "no"]);
export type OutputPort = z.infer<typeof outputSchema>;
const attachmentSchema = z.object({ source:id, port:outputSchema });
export type Attachment = z.infer<typeof attachmentSchema>;
const linkSchema = attachmentSchema.extend({target:id}).strict();
const moveSchema = z.object({node:id, fromX:coordinate, fromY:coordinate, x:coordinate, y:coordinate}).strict();
// 通用设置: the goal every task starts with and the profiles a node encouraged to delegate may pick.
export const runOverviewSchema = z.object({ goal:z.string().max(4000).optional(), suggestedSubagents:suggestedSubagentsSchema.optional() }).strict();
export type RunOverview = z.infer<typeof runOverviewSchema>;
/** A graph's 通用设置 with empty values left out, so an empty goal and no goal compare equal. */
export function runOverview(graph: RunOverview): RunOverview {
  const goal = graph.goal?.trim() ? graph.goal : undefined, items = graph.suggestedSubagents ?? [];
  return {...(goal && {goal}), ...(items.length && {suggestedSubagents:items.map(({profileId, purpose}) => ({profileId, ...(purpose && {purpose})}))})};
}
export const sameRunOverview = (a: RunOverview, b: RunOverview) => JSON.stringify(runOverview(a)) === JSON.stringify(runOverview(b));
export const runGraphEditSchema = z.object({
  request:id, nodes:z.array(nodeSchema).max(maxFlowNodes), links:z.array(linkSchema).max(maxFlowNodes * 128), moves:z.array(moveSchema).max(maxFlowNodes),
  updates:z.array(z.object({node:id, before:nodeSettingsSchema, after:nodeSettingsSchema}).strict()).max(maxFlowNodes).optional(),
  overview:z.object({before:runOverviewSchema, after:runOverviewSchema}).strict().optional(),
}).strict();
export type RunGraphEdit = z.infer<typeof runGraphEditSchema>;
export const drawingSchema = z.object({ id, project: id.optional(), name: z.string().trim().min(1).max(100), revision: z.number().int().nonnegative(),
  goal:z.string().max(4000).optional(),
  suggestedSubagents:suggestedSubagentsSchema.optional(),
  entry: id.nullable(), entries:id.array().max(maxFlowNodes).optional(), nodes: z.array(nodeSchema.transform(normalizeNodeGuidance)).max(maxFlowNodes) });
export type Drawing = z.infer<typeof drawingSchema>;
export const messageActorSchema = z.enum(["user", "agent", "system"]);
export const autoReviewReportSchema = z.object({
  goal:z.string().trim().min(1).max(2000), done:z.string().trim().min(1).max(4000), next:z.string().trim().min(1).max(2000),
  drift:z.string().trim().max(2000).optional(),
}).strict();
export type AutoReviewReport = z.infer<typeof autoReviewReportSchema>;
const autoReviewSchema = z.object({
  visit:z.number().int().positive(), review:z.number().int().positive(), minutes:z.number().int().positive().optional(),
  report:autoReviewReportSchema.optional(),
}).strict();
export type AutoReview = z.infer<typeof autoReviewSchema>;
const messageSchema = z.object({ seq: z.number().int(), originSeq: z.number().int().positive().optional(), at: z.string(), by: z.string(), actor: messageActorSchema, text: z.string(), node: z.string().nullable(), visit: z.number().int().positive().optional(), suggestion:z.string().optional(),
  target:chatTargetSchema.optional(), replyTo:z.number().int().positive().optional(), deliveredTo:z.record(z.string(),z.number().int().positive()).optional(),
  sourceAgentId:z.string().optional(), sourceAgentServerId:z.string().optional(), originRoutesMention:z.literal(true).optional(),
  nativeRecipients:z.record(z.string(),z.string()).optional(), skippedRecipients:z.array(z.string()).optional(),
  pendingTimelineAgent:z.string().optional(),
  // 节点复核: Flow's request to a node's session, or the session's report on it (with `report`).
  autoReview:autoReviewSchema.optional(),
  // A message another host wrote into a replicated run: that host and the message's number there.
  author:z.object({host:z.string().min(1).max(160), seq:z.number().int().positive()}).strict().optional() });
export type Message = z.infer<typeof messageSchema>;
export { messageSchema };
export const nativeDeliveryKind = "flow-node-delivery";
export const nativeDeliverySchema = z.object({
  run:id, node:id, agent:z.string().min(1), visit:z.number().int().positive(), seq:z.number().int().positive(),
  title:z.string(), summary:z.string(),
});
export type NativeDelivery = z.infer<typeof nativeDeliverySchema>;
export const artifactSchema=z.object({sha:z.string().regex(/^[0-9a-f]{64}$/),name:z.string(),path:z.string(),mime:z.string(),bytes:z.number().int().nonnegative(),visit:z.number().int()});
export type Artifact=z.infer<typeof artifactSchema>;
const recordedCommitSchema=z.object({hash:z.string(),cwd:z.string(),visit:z.number().int()});
export const pendingSubmissionSchema=z.object({
  id:id.optional(), summary:z.string(), visit:z.number().int().positive(), requirementsVersion:z.number().int().positive().optional(),
  receipts:z.array(receiptSchema).optional(), commits:z.array(recordedCommitSchema).optional(), artifacts:z.array(artifactSchema).optional(),
});
const deliveryReviewSchema = z.object({
  visit:z.number().int().positive(), viewed:z.boolean(), archive:z.enum(["none","manual","queued","archived"]), error:z.string().optional(),
});
export type DeliveryReview = z.infer<typeof deliveryReviewSchema>;
export const maxDeclaredPaths = 64;
const declarationSchema = z.object({ visit:z.number().int().positive(), repo:z.string().min(1).max(600),
  paths:z.array(z.object({path:z.string().min(1).max(512), at:z.string()}).strict()).max(maxDeclaredPaths) }).strict();
export type Declaration = z.infer<typeof declarationSchema>;
/**
 * One declared path as the host that started the run arbitrates it. `held` paths are the node's to change; a `queued`
 * path waits for `holder`; a `revoked` path was held too long while another node waited, and went to that node.
 * `since` is when the node got the path, or when it started waiting.
 */
export const claimSchema = z.object({
  node:id, visit:z.number().int().positive(), path:z.string(), repo:z.string(), status:z.enum(["held","queued","revoked"]),
  at:z.string(), since:z.string(),
  holder:z.object({run:id, node:id, name:z.string(), host:z.string().optional()}).strict().optional(),
  position:z.number().int().positive().optional(),
}).strict();
export type Claim = z.infer<typeof claimSchema>;
/** Two declared paths overlap when one is the other, holds the other, or is the other's Unity .meta. */
export function pathsOverlap(a: string, b: string) {
  return a === b || a.startsWith(b + "/") || b.startsWith(a + "/") || a === b + ".meta" || b === a + ".meta";
}
const handoffSchema = z.object({direct:z.record(z.string(),z.number().int().positive()).optional(),agents:z.record(z.string(),z.number().int().positive()), suggestions:z.array(z.number().int().positive())});
export type Handoff = z.infer<typeof handoffSchema>;
const executionSchema = z.object({ receipts:z.array(receiptSchema).default([]), artifacts:z.array(artifactSchema).default([]), phase: z.enum(["pending", "running", "waiting", "blocked", "done"]), visit: z.number().int(), agentId: z.string().nullable(),
  lastInteractionAt:z.string().optional(), replyTo:z.number().int().positive().optional(),
  // The node's session as the host running it last saw it: in a turn, idle after one, or failed in its last turn.
  // `stuck` says what 领航员 there found after a failed turn: a used-up limit to wait out, or an error left to the user.
  session:z.object({status:z.enum(["running","idle","error"]), since:z.string(), stuck:z.enum(["quota","held"]).optional()}).optional(),
  // Tool permissions the session waits on. Native questions are in `questions`.
  permissions:z.array(z.string().max(200)).max(64).optional(),
  // 节点复核: when the session's stretch of work without the user began, moved on by the time it didn't work, and since when
  // an ended turn, a permission or a question pauses it.
  reviewClock:z.object({from:z.string(), paused:z.string().optional()}).optional(),
  // How many 节点复核 Flow sent this visit.
  reviews:z.number().int().positive().optional(),
  closedThrough:z.number().int().nonnegative().optional(),
  pendingSubmission:pendingSubmissionSchema.optional(),
  questionId:id.optional(),
  questions:z.array(z.object({id:z.string(),text:z.string(),visit:z.number().int()})).optional(),
  resolvedQuestions:z.array(z.string()).optional(),
  returned:z.array(z.object({candidate:pendingSubmissionSchema,note:z.string()})).optional(),
  approvals:z.array(z.object({visit:z.number().int(),id:z.string(),items:z.array(id).optional(),version:z.number().int().positive().optional(),at:z.string()})).optional(),
  rounds:z.array(z.object({visit:z.number().int(),workspace:z.string(),round:z.number().int()})).optional(),
  inputReads:z.record(z.string(),z.string()).optional(),
  managedTitle:z.string().optional(),
  requirementsVersion:z.number().int().positive().optional(),
  // Only the host executing this node advances this counter. A delayed replica cannot restore a retired candidate.
  ownerRevision:z.number().int().nonnegative().optional(),
  revisions:z.array(z.object({version:z.number(),visit:z.number(),reason:z.string(),before:z.array(deliveryItemSchema),after:z.array(deliveryItemSchema)})).optional(),
  turns: z.array(z.string()), nullTurnOpen: z.boolean(), launch: z.enum(["none", "needed", "sending"]), delivery: z.number().int(),
  reason: z.string(), requiredAction:maintainerRequestText.optional(), result: z.string(), retryNote:z.string().optional(), arrivals: z.record(z.string(), z.number().int()), queued: z.number().int(),
  from: z.string().nullable(), joinWaiting:z.boolean().optional(), lastExit:outputSchema.optional(), webhook: z.object({key:z.string().uuid(), accepted:localWebhookEventSchema.optional(), since:z.string().optional()}).optional(),
  review:deliveryReviewSchema.optional(), sessionStartVisit:z.number().int().positive().optional(), handoff:handoffSchema.optional(),
  workspaceId:z.string().min(1).optional(),
  // Flow created this node's own workspace in its project's checkout, and archives it with the node's session.
  ownWorkspace:z.boolean().optional(),
  // A node that relays from this one still worked in its own workspace when this node archived. The last of them closes it.
  workspaceKept:z.boolean().optional(),
  worktreeBranch:z.string().min(1).optional(),
  // Keep the same source commit if the host needs to retry an idempotent workspace creation.
  remoteWorktreeBase:z.object({ref:z.string(),head:z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)}).optional(),
  pullRequest:z.object({url:z.string().url(), head:z.string().optional(), mergeable:z.boolean().optional(),
    dispatched:z.array(z.string()).optional(), watcher:z.string().optional(), cleanup:z.string().optional()}).optional(),
  arriving:z.record(z.string(),z.array(handoffSchema.nullable())).optional(), queuedHandoffs:z.array(handoffSchema.nullable()).optional(),
  remoteStartSeq:z.number().int().nonnegative().optional(),
  remoteVisits:z.array(z.object({ visit:z.number().int().positive(), workerRun:id, workspaceId:z.string().min(1), syncedAt:z.string().optional(),
    chatSeq:z.number().int().nonnegative().optional(), contextSeq:z.number().int().nonnegative().optional(),
    resultSeq:z.number().int().nonnegative().optional(), decisionIds:z.array(id).optional(), approveSubmission:id.optional() })).optional(),
  // 声明占用: the repository paths this node's agent declared for its visit, each with when it declared it. `repo` names
  // the repository on every host. Delivering the visit clears it.
  declaration:declarationSchema.optional(),
  // The LFS files Flow locked for this node, and why the last lock or unlock failed.
  lfsLocks:z.array(z.string()).max(400).optional(), lfsError:z.string().max(2000).optional(),
  // The claim states Flow last told this node's agent.
  claimNotice:z.string().max(20000).optional(),
  archived: z.boolean(), commits: z.array(recordedCommitSchema).default([]) });
export type Execution = z.infer<typeof executionSchema>;
export { executionSchema };
export function canEditPendingNode(state?: Execution): boolean {
  return !!state && state.visit === 0 && state.agentId === null && (state.phase === "pending" || isWaitingForJoin(state));
}
/**
 * Where a node stands in its run's progress. "blocked" is only stuck for an agent: a human node waits there for
 * the user's choice, a webhook for its event, and a join for its other branches.
 */
export type ProgressKey = Execution["phase"] | "joining";
export function progressKey(state?: Execution, kind?: FlowNode["kind"]): ProgressKey {
  if (!state) return "pending";
  if (state.phase==="running" && state.questions?.length)return "waiting";
  if (state.phase !== "blocked") return state.phase;
  if (isWaitingForJoin(state)) return "joining";
  return kind === "human" || kind === "webhook" ? "waiting" : "blocked";
}
export const joinWaitReason = "汇合还缺前驱交付，请核对所选路径";
export function isWaitingForJoin(state: Execution): boolean {
  // Earlier runs recorded the pending arrivals and the reason without a dedicated flag.
  return state.phase === "blocked" && (state.joinWaiting ?? (state.reason === joinWaitReason && Object.values(state.arrivals).some(Boolean)));
}

// Keep the same action names in the run index, graph, task cards and workspace badges.
export const attentionLabels = {reply:"待回复", delivery:"待验收", decision:"待判断", blocked:"阻断"} as const;
export function attentionKind(state: Execution, kind: FlowNode["kind"]): keyof typeof attentionLabels | undefined {
  const phase = progressKey(state, kind);
  if (phase === "waiting") {
    if (kind === "agent") return state.pendingSubmission ? "delivery" : "reply";
    if (kind === "human" && state.visit > 0) return "decision";
  }
  if (phase === "blocked" && kind === "agent" && state.visit > 0) return "blocked";
}
/**
 * What the session of an agent node still at work is doing, in Paseo's words: running a turn, idle after one without
 * delivering, waiting on the user's answer or a tool permission, or failed in its last turn. A node that is not at
 * work, or still starting, has none. States from older hosts carry no session and count as running.
 */
export type SessionActivity = "running" | "idle" | "reply" | "input" | "error";
export const sessionLabels = {running:"运行中", idle:"空闲", reply:attentionLabels.reply, input:"需要输入", error:"出错"} as const;
export function sessionActivity(state: Pick<Execution, "phase" | "launch" | "session" | "permissions" | "questions"> | undefined,
    kind: FlowNode["kind"] = "agent"): SessionActivity | undefined {
  if (!state || kind !== "agent" || state.phase !== "running" || state.launch !== "none") return;
  if (state.questions?.length) return "reply";
  if (state.permissions?.length) return "input";
  return state.session?.status === "idle" ? "idle" : state.session?.status === "error" ? "error" : "running";
}
const hostId = z.string().min(1).max(160);
export const messageRefSchema = z.object({host:hostId, seq:z.number().int().positive()}).strict();
export type MessageRef = z.infer<typeof messageRefSchema>;
/**
 * A node's finished visit, or an entry, as the hosts of a replicated run exchange it. The host that runs each target
 * enters it. Suggestions name chat messages by their author host and number there.
 */
export const crossingSchema = z.object({
  id:z.string().min(1).max(400), source:id.nullable(), port:outputSchema.optional(), visit:z.number().int().nonnegative(),
  targets:z.array(id).max(maxFlowNodes), direct:handoffSchema.shape.direct,agents:z.record(z.string(),z.number().int().positive()).optional(),
  suggestions:z.array(messageRefSchema).optional(), choice:z.boolean().optional(), by:hostId,
}).strict();
export type Crossing = z.infer<typeof crossingSchema>;
const replicaSchema = z.object({
  // Fixed when the run starts: the host that started it, and every host that keeps a live copy of it.
  home:hostId, hosts:z.array(hostId).min(2).max(16),
  // The host this copy is on.
  self:hostId,
  // The host that runs each node. Only that host writes the node's state; the other copies mirror it. The starting host
  // may move a node that has not started, and every copy then begins its state afresh.
  owners:z.record(z.string(),hostId),
  graphRevision:z.number().int().nonnegative(),
  crossings:z.array(crossingSchema), applied:z.array(z.string()),
  deletedDecisions:z.array(z.string()).optional(),
  // Per peer: how much of this copy's own journal it has, what this copy last delivered to it, and the crossings it applied.
  peers:z.record(z.string(),z.object({journal:z.number().int().nonnegative(), sent:z.string().optional(), applied:z.array(z.string()).optional(), syncedAt:z.string().optional()}).strict()),
}).strict();
export type Replica = z.infer<typeof replicaSchema>;
/** Whether this copy runs the node. A run on a single host runs every node. */
export function ownsNode(run: Pick<Run,"replica">, node: string): boolean {
  return !run.replica || run.replica.owners[node] === run.replica.self;
}
/** Whether this is the copy on the host that started the run. */
export function isHomeCopy(run: Pick<Run,"replica">): boolean {
  return !run.replica || run.replica.home === run.replica.self;
}
/**
 * Where each node of a replicated run runs. A task runs on its configured host. A gate runs on the host of the tasks
 * before it when they share one, otherwise on the starting host. Nodes in `placed` keep their host.
 */
export function assignOwners(nodes: readonly FlowNode[], home: string, placed: Readonly<Record<string,string>> = {}): Record<string,string> {
  const owners: Record<string,string> = {...placed};
  for (const node of nodes) if (node.kind === "agent" && !owners[node.id]) owners[node.id] = node.remote?.hostId ?? home;
  for (let changed = true; changed;) {
    changed = false;
    for (const node of nodes) {
      if (owners[node.id]) continue;
      const before = nodes.filter(candidate => outputs(candidate).includes(node.id));
      if (before.some(candidate => !owners[candidate.id])) continue;
      const hosts = new Set(before.map(candidate => owners[candidate.id]));
      owners[node.id] = hosts.size === 1 ? [...hosts][0] : home;
      changed = true;
    }
  }
  for (const node of nodes) owners[node.id] ??= home;
  return owners;
}
/** Whether this copy runs the node. A run on one host runs every node, except the tasks an older run sends to another host. */
export function runsHere(run: Pick<Run,"replica">, node: FlowNode): boolean {
  return run.replica ? run.replica.owners[node.id] === run.replica.self : !(node.kind === "agent" && node.remote);
}
/**
 * The nodes on other hosts that may have started, or taken a delivery, without the starting host knowing yet: the targets
 * of every crossing, and whatever a node at work there can reach without passing through a node of the starting host.
 */
function mayHaveStarted(run: Pick<Run,"graph"|"states"> & {replica: Replica}): Set<string> {
  const {owners, self, crossings} = run.replica;
  const nodes = new Map(run.graph.nodes.map(node => [node.id, node]));
  const away = (id: string) => nodes.has(id) && owners[id] !== self;
  const started = new Set([...crossings.flatMap(crossing => crossing.targets),
    ...[...nodes.keys()].filter(id => !canEditPendingNode(run.states[id]))].filter(away));
  for (const work = [...started]; work.length;)
    for (const target of outputs(nodes.get(work.pop()!)!)) if (away(target) && !started.has(target)) { started.add(target); work.push(target); }
  return started;
}
/**
 * Whether a placed node can still move to another host of its run. Only the starting host moves nodes. It knows for
 * certain that its own nodes have not started. A node on another host moves only while nothing there can have started it.
 */
export function canMoveNode(run: Pick<Run,"replica"|"graph"|"states">, node: string): boolean {
  const replica = run.replica;
  if (!replica || replica.self !== replica.home || !canEditPendingNode(run.states[node])) return false;
  return replica.owners[node] === replica.self || !mayHaveStarted({...run, replica}).has(node);
}
/**
 * The hosts a node of a running run may use: the run's hosts for a new node or one that can still move, otherwise its own.
 * A run on one host keeps new tasks on it, except an older run that already sends tasks to other hosts.
 */
export function runNodeHosts(run: Pick<Run,"replica"|"graph"|"states">, node: string, self: string): string[] | undefined {
  if (run.replica) return run.replica.owners[node] && !canMoveNode(run, node) ? [run.replica.owners[node]] : run.replica.hosts;
  return run.graph.nodes.some(candidate => candidate.kind === "agent" && candidate.remote) ? undefined : [self];
}
/** The hosts a template's tasks run on, besides the one it is started on. */
export function drawingHosts(nodes: readonly FlowNode[]): string[] {
  return [...new Set(nodes.flatMap(node => node.kind === "agent" && node.remote ? [node.remote.hostId] : []))];
}
export const runSchema = z.object({ id, graph: drawingSchema, profiles:z.array(launchProfileSchema).optional(), workspaceId: z.string().optional(), cwd: z.string().optional(), started: z.string(),
  decisions:z.array(decisionSchema).optional(), decisionRevision:z.number().int().nonnegative().optional(),
  // Local revisions and parent relationships never travel with a peer's replica.
  decisionChanges:z.array(z.object({id,node:id.nullable(),revision:z.number().int().nonnegative(),removed:z.boolean()})).optional(),
  childBindings:z.array(z.object({agent:z.string(),parent:z.string(),root:z.string(),node:id,visit:z.number().int().positive(),workspace:z.string().optional()})).optional(),
  decisionClaimKeys:z.array(z.string()).optional(),
  extensions:z.array(attachmentSchema.extend({node:id})).optional(),
  graphEdits:z.array(z.object({request:id, signature:z.string(), nodes:z.array(id), links:z.array(linkSchema)})).optional(),
  webhookReceipts:z.array(z.object({ path:z.string(), delivery:z.string(), fingerprint:z.string() })).optional(),
  remoteContextSeq:z.number().int().nonnegative().optional(),
  remoteSource:z.object({ host:id, run:id, createdWorkspace:z.string().min(1).optional(),
    neighborhood:z.object({previous:z.array(z.string()), next:z.array(z.string()), from:z.string().optional()}).optional(),
    members:z.array(z.object({id,name:z.string(),agent:z.string().optional()})).optional(), memberSessionsKnown:z.boolean().optional(), humanSuccessors:z.boolean().optional(),
    pendingDecisionIds:z.array(id).optional(), decisionRevision:z.number().int().nonnegative().optional(), confirmedSubmission:id.optional() }).optional(),
  status: z.enum(["active", "ready", "closing", "closed"]), ended: z.string().nullable(), states: z.record(z.string(), executionSchema),
  messages: z.array(messageSchema), descendants: z.array(z.string()), archivePending: z.array(z.string()), archiveScanned: z.boolean(),
  error: z.string(), launchKey: z.string(), replica:replicaSchema.optional(),
  // The settings of the host that started the run, and its 声明占用 as that host arbitrates it.
  options:flowOptionsSchema.optional(), claims:z.array(claimSchema).max(maxFlowNodes * maxDeclaredPaths).optional(),
  // What this host's 领航员 remembers about the run. It never travels to another host.
  navigator:navigatorStateSchema.optional() });
export type Run = z.infer<typeof runSchema>;

// The same visit may have returned submissions made before revisions. Completed visits
// use their final definition. A returned candidate carries its own version when available.
export function itemsAt(run:Run,node:WorkNode,visit:number,version?:number) {
  const {revisions}=run.states[node.id];
  const changed=revisions?.find(r=>version===undefined ? r.visit>visit : r.version===version);
  return changed?.before ?? node.deliverables ?? [];
}
/** A remote session exists once its execution host has acknowledged its binding. */
export function chatMembers(run:Run) {
  return run.graph.nodes.flatMap(node=>{
    const state=run.states[node.id];
    if(node.kind!=="agent" || !state?.agentId || state.archived || state.launch!=="none" ||
        (node.remote && !run.replica && !state.remoteVisits?.some(binding=>binding.visit===state.visit)))return [];
    return [{id:node.id,name:node.name,agent:state.agentId}];
  });
}
/** Only the owning native session can acknowledge the exact journal entry shown in its transcript. */
export function nativeDeliveryReview(run: Run, agent: string, record: NativeDelivery) {
  if (run.id !== record.run || record.agent !== agent || run.states[record.node]?.agentId !== agent) return;
  const event = run.messages.find(m => m.seq === record.seq);
  if (event?.actor !== "system" || event.node !== record.node || event.visit !== record.visit || event.text !== record.summary || !event.text.startsWith("已交付 · ")) return;
  const review = deliveryReview(run, record.node);
  if (review?.visit === record.visit) return review;
}
/** A stored acknowledgement applies only to the latest delivered visit of this session. */
export function deliveryReview(run: Run, nodeId: string): DeliveryReview | undefined {
  const state = run.states[nodeId];
  if (!state?.agentId || state.visit < 1) return;
  if (state.phase === "done" || isWaitingForJoin(state)) {
    if (state.review?.visit === state.visit) return state.review;
    const delivered = state.phase === "done" || run.messages.some(m =>
      m.node === nodeId && m.actor === "system" && m.visit === state.visit && m.text.startsWith("已交付 · "));
    if (delivered) return {visit:state.visit, viewed:false, archive:state.archived ? "archived" : run.status === "closed" ? "manual" : "none"};
  }
  if (run.status !== "closed" && run.status !== "closing") return;
  // The last visit was interrupted. Only the last real delivery of this particular native session can be reviewed.
  let last = state.review;
  if (!last) {
    const index = run.messages.findLastIndex(m => m.node === nodeId && m.actor === "system" && m.text.startsWith("已交付 · "));
    if (index < 0) return;
    const event = run.messages[index], manifest = run.messages[index - 1];
    const numbered = manifest?.node === nodeId && manifest.actor === "system" && /^已交付清单 · 第 (\d+) 次 · Workspace /.exec(manifest.text);
    const visit = event.visit ?? (numbered ? Number(numbered[1]) : undefined);
    if (!visit || visit < (state.sessionStartVisit ?? 1) || visit >= state.visit) return;
    last = {visit,viewed:false,archive:"manual"};
  }
  return {...last, archive:state.archived || last.archive === "archived" ? "archived" : "manual"};
}
export const dbSchema = z.object({ version: z.literal(1), portGridAligned: z.literal(true).optional(), drawings: z.array(drawingSchema), runs: z.array(runSchema),
  // Replicated runs this host left after it was no longer needed. Their copies on other hosts no longer sync here.
  departed: z.array(z.string()).max(4000).optional() });
export type Database = z.infer<typeof dbSchema>;
export const profilesRpc = defineRpc({ name:"flow.profiles", input:z.object({}), output:z.array(profileChoiceSchema) });
export const catalogRpc = defineRpc({ name:"flow.workspaces", input:z.object({}), output:z.array(z.object({id:z.string(), project:z.string(), projectName:z.string(), name:z.string(), cwd:z.string(),
  /** The workspace's project is a Git project. Flow 1.6.1 and earlier leave it out. */
  git:z.boolean().optional()})) });
/** A branch a new worktree can start from: `name` as the menu shows it, `ref` as 来源分支 A stores it. */
const branchChoiceSchema = z.object({ name:z.string(), ref:z.string() });
export type BranchChoice = z.infer<typeof branchChoiceSchema>;
/** A checkout of a project: its main one, or a linked Git worktree. `date` is its last commit's. */
const worktreeChoiceSchema = z.object({ path:z.string(), name:z.string(), main:z.boolean(), date:z.string().optional() });
export type WorktreeChoice = z.infer<typeof worktreeChoiceSchema>;
/** The checkouts of a project on this host, from `git worktree list`; a project outside Git has only its directory. */
export const projectWorktreesRpc = defineRpc({ name:"flow.project-worktrees", input:z.object({ projectId:z.string().min(1) }).strict(),
  output:z.object({ git:z.boolean(), worktrees:z.array(worktreeChoiceSchema) }) });
/** The local and remote-tracking branches of a workspace's repository; `git` is false outside Git. */
/** The branches of a project's repository, or of the repository of a workspace (nodes saved before Flow 1.6.4). */
export const gitBranchesRpc = defineRpc({ name:"flow.git-branches",
  input:z.union([z.object({ projectId:z.string().min(1) }).strict(), z.object({ workspaceId:z.string().min(1) }).strict()]),
  output:z.object({ git:z.boolean(), local:z.array(branchChoiceSchema), remote:z.array(branchChoiceSchema) }) });
const runSummarySchema = z.object({ id, flow:id, project:z.string().optional(), workspaceId:z.string().optional(), name:z.string(), status:runSchema.shape.status,
  started:z.string(), completed:z.number().int(), total:z.number().int(), decisions:z.number().int(), pendingArchive:z.number().int().optional(),
  round:z.number().int().optional(), waiting:z.number().int().optional(), blocked:z.number().int().optional(), urgent:z.string().optional(),
  progress:z.object({ done:z.number().int(), running:z.number().int(), waiting:z.number().int(), joining:z.number().int(), blocked:z.number().int() }).optional(),
  shareable:z.boolean().optional(),replica:z.object({home:z.string(), hosts:z.array(z.string())}).optional(),
  // The run's 领航员, on the host that started the run: its workspace, how many checks it made, how the run stands while it
  // checks, and whether it shows its own icon rather than its project's.
  navigator:z.object({workspace:z.string(), checks:z.number().int().optional(), status:z.enum(navigatorStatuses).optional(), icon:z.boolean().optional()}).optional() });
export type RunSummary = z.infer<typeof runSummarySchema>;
export const listFlows = defineRpc({ name:"flow.list", input:z.object({ project:z.string().optional(), version:z.literal(2).optional() }), output:z.object({
  drawings:z.array(drawingSchema), runs:z.array(runSummarySchema) }) });
export const saveFlow = defineRpc({ name:"flow.save", input:drawingSchema, output:drawingSchema });
export const deleteFlow = defineRpc({name:"flow.delete-template",input:z.object({flow:id,revision:z.number().int().positive()}),output:z.boolean()});
export const clearFlowCache = defineRpc({name:"flow.clear-cache",input:z.object({}),output:z.object({
  templates:z.number().int().nonnegative(),runs:z.number().int().nonnegative(),previewsCleared:z.boolean(),
})});
export const startFlow = defineRpc({ name:"flow.start", input:z.object({ flow:id, revision:z.number().int(), request:id,
  // Every host that keeps a live copy of the run, this one included. Required when a task runs on another host.
  hosts:z.array(hostId).max(16).optional() }), output:z.object({ id }) });
const publicProfilesSchema = z.array(publicLaunchProfileSchema).optional();
export const getRun = defineRpc({ name:"flow.run", input:z.object({ run:id }), output:runSchema.extend({ profiles:publicProfilesSchema }) });
export function publicRun(run: Run) {
  const {childBindings,decisionChanges,...visible}=run;
  return { ...visible, profiles:publicProfilesSchema.parse(run.profiles) };
}
export const appendRunNode = defineRpc({ name:"flow.append", input:attachmentSchema.extend({run:id,node:nodeSchema}).strict(), output:z.object({node:id}) });
export const applyRunGraph = defineRpc({ name:"flow.apply-graph", input:runGraphEditSchema.extend({run:id}), output:z.object({run:id}) });
export const artifactRpc=defineRpc({name:"flow.artifact",input:z.object({run:id,sha:artifactSchema.shape.sha,offset:z.number().int().nonnegative()}),output:z.object({chunk:z.string(),next:z.number(),total:z.number()})});
export const humanAction = defineRpc({ name:"flow.action", input:z.object({ run:id, node:id, visit:z.number().int(),
  action:z.enum(["yes","no","retry","reset","accept","answer","return"]), submissionId:id.optional(), suggestion:z.string().trim().max(4000).optional(),
  waitForDispatch:z.boolean().optional() })
  .refine(i=>i.action!=="retry" || !!i.suggestion,{message:"请填写重试说明",path:["suggestion"]}), output:z.boolean() });
export const reviseDelivery=defineRpc({name:"flow.revise-delivery",input:z.object({
  run:id,node:id,visit:z.number().int().positive(),version:z.number().int().positive(),candidate:id.optional(),
  items:z.array(deliveryItemSchema).min(1).max(64)
}).strict(),output:z.boolean()});
const reviewRequest = z.object({run:id,node:id,visit:z.number().int().positive()}).strict();
export const markDeliveryViewed = defineRpc({name:"flow.delivery-viewed", input:reviewRequest, output:z.boolean()});
export const archiveDelivery = defineRpc({name:"flow.delivery-archive", input:reviewRequest, output:z.boolean()});
export const archiveFlowWorkspace = defineRpc({name:"flow.workspace-archive", input:z.object({workspace:z.string().min(1).max(160)}).strict(), output:z.boolean()});
export const mergeFlowPullRequest = defineRpc({name:"flow.merge-pr",input:reviewRequest,output:z.boolean()});
export const webhookIntegration = defineRpc({ name:"flow.webhook-integration",
  input:z.object({run:id,node:id,visit:z.number().int().positive(),action:z.enum(["details","secret","check"]).optional()}).strict(),
  output:z.object({url:z.string().url(),secret:z.string().optional(),detail:z.string().optional(),result:z.enum(["yes","no","ignored"]).optional()}) });
export type WebhookIntegrationReply = z.infer<typeof webhookIntegration.output>;
export const sendChat = defineRpc({ name:"flow.chat", input:z.object({ run:id, text:z.string().trim().min(1).max(8000), target:chatTargetSchema.optional() }), output:z.boolean() });
export const updateDecision = defineRpc({name:"flow.edit-decision",input:z.object({
  run:id, action:z.enum(["add","update","delete"]), id:id.optional(), text:decisionText.optional(), expectedText:decisionText.optional(),
}).strict(),output:z.boolean()});
export const setBroadcastPermission = defineRpc({name:"flow.set-broadcast-permission",input:z.object({
  run:id, node:id, allowed:z.boolean(),
}).strict(),output:z.boolean()});
export const closeRun = defineRpc({ name:"flow.close", input:z.object({ run:id }), output:z.boolean() });
export const badgesRpc = defineRpc({ name:"flow.badges", input:z.object({}), output:z.array(z.object({ agent:z.string(), node:z.string(),
  nodeId:id.optional(), visit:z.number().int().nonnegative().optional(), tag:z.string(), run:z.string(), originHost:id.optional(), round:z.number().int(), phase:executionSchema.shape.phase, action:z.string(), workspace:z.string(), ownWorkspace:z.boolean().optional(), pendingArchive:z.boolean().optional(), unviewed:z.boolean().optional(),
  // The full name of the node this run created the workspace for, which the workspace's title came from.
  createdFor:z.string().optional(),
  // Reachable conversations in an explicit relay. A retry in the same conversation keeps its place.
  relay:z.object({source:id,position:z.number().int().positive(),summary:z.string()}).optional(),
  // What a waiting node waits for: the user's choice at the gate after it, its delivery's acceptance, or a reply.
  waitingFor:z.enum(["decision","delivery","reply"]).optional(),
  // A node at work whose session is not running a turn: idle without delivering, waiting on a tool permission, or failed.
  activity:z.enum(["idle","input","error"]).optional() })) });
export type Badge = z.infer<typeof badgesRpc.output>[number];

export function outputTargets(node: FlowNode, port: OutputPort): string[] {
  if (node.kind === "agent") return port === "next" ? node.next : [];
  if (port === "next") return [];
  const first = node[port], rest = node.parallel?.[port] ?? [];
  return first ? [first, ...rest] : [...rest];
}

export function drawingEntries(drawing: Pick<Drawing,"entry"|"entries">): string[] {
  return drawing.entries ?? (drawing.entry ? [drawing.entry] : []);
}

export function pullRequestInputs(nodes: FlowNode[], target: string) {
  return nodes.flatMap(node => node.kind === "agent" && node.next.includes(target)
    ? (node.deliverables ?? []).filter(item => item.check?.type === "github-pr")
      .map(item => ({node:node.id,item:item.id,label:node.name+" · "+item.name})) : []);
}

export function pullRequestInput(nodes: FlowNode[], node: Extract<FlowNode,{kind:"webhook"}>) {
  const options = pullRequestInputs(nodes,node.id), binding = node.pullRequest;
  return binding?.node || binding?.item
    ? options.find(option => option.node === binding.node && option.item === binding.item)
    : options.length === 1 ? options[0] : undefined;
}

export function withOutputTargets(node: FlowNode, port: OutputPort, targets: readonly string[]): FlowNode {
  if (node.kind === "agent" && port === "next") return {...node, next:[...targets]};
  if (node.kind === "agent" || port === "next") throw Error("这个节点没有所选出口");
  const parallel = {...node.parallel};
  if (targets.length > 1) parallel[port] = targets.slice(1);
  else delete parallel[port];
  const result = {...node, [port]: targets[0] ?? null};
  if (parallel.yes?.length || parallel.no?.length) result.parallel = parallel;
  else delete result.parallel;
  return result;
}

export function addOutputTarget(node: FlowNode, port: OutputPort, target: string): FlowNode {
  const current = outputTargets(node, port);
  return current.includes(target) ? node : withOutputTargets(node, port, [...current, target]);
}

export function outputs(node: FlowNode): string[] {
  return node.kind === "agent" ? node.next : [...outputTargets(node,"yes"), ...outputTargets(node,"no")];
}

/**
 * The nodes that work, wait, collect a join, or that some path of the graph leads to from them, including the targets
 * of crossings still on their way. A delivered task outside this set is unreachable: no unfinished node can send work
 * back to it.
 */
export function reachableNodes(run: Run): Set<string> {
  const nodes = new Map(run.graph.nodes.map(node => [node.id, node]));
  const live = new Set(run.graph.nodes.filter(node => {
    const state = run.states[node.id];
    return state && (state.phase === "running" || state.phase === "waiting" || state.phase === "blocked" || state.queued > 0 ||
      Object.values(state.arrivals).some(Boolean));
  }).map(node => node.id));
  for (const {target} of arrivalsInFlight(run)) live.add(target);
  for (const work = [...live]; work.length;) {
    const node = nodes.get(work.pop()!);
    for (const target of node ? outputs(node) : []) if (!live.has(target)) { live.add(target); work.push(target); }
  }
  return live;
}

/** Each node a crossing has yet to enter because the node's host has not applied it, with the node it comes from. */
export function arrivalsInFlight(run: Run): {source: string | null; target: string}[] {
  const replica = run.replica;
  if (!replica) return [];
  return replica.crossings.flatMap(crossing => crossing.targets.filter(target => {
    const owner = replica.owners[target];
    return owner === replica.self ? !replica.applied.includes(crossing.id) : !replica.peers[owner]?.applied?.includes(crossing.id);
  }).map(target => ({source:crossing.source, target})));
}
/** Whether a crossing still waits for the host of one of its targets. */
export function crossingsInFlight(run: Run): boolean {
  return arrivalsInFlight(run).length > 0;
}

/**
 * The nodes a run will never reach: they have not started, and no unfinished work leads to them, such as the other side
 * of a decision already made. The run's progress counts them as finished. A new link to one makes it reachable again.
 */
export function unreachableNodes(run: Run): Set<string> {
  const reachable = reachableNodes(run);
  return new Set(run.graph.nodes.filter(node => {
    const state = run.states[node.id];
    return !reachable.has(node.id) && (!state || (state.visit === 0 && state.phase === "pending"));
  }).map(node => node.id));
}

/** The agent nodes some path of the graph leads from to this node, in graph order. */
export function upstreamAgents(nodes: readonly FlowNode[], id: string): WorkNode[] {
  const seen = new Set<string>(), queue = [id];
  while (queue.length) {
    const target = queue.pop()!;
    for (const node of nodes) if (!seen.has(node.id) && outputs(node).includes(target)) { seen.add(node.id); queue.push(node.id); }
  }
  return nodes.filter((node): node is WorkNode => node.kind === "agent" && node.id !== id && seen.has(node.id));
}

/** The node at the end of a relay chain, whose workspace the relay runs in. Undefined without relay, or when the chain breaks or loops. */
export function relaySource(nodes: readonly FlowNode[], node: WorkNode): WorkNode | undefined {
  const seen = new Set([node.id]);
  let current = node;
  while (current.relay) {
    const next = nodes.find(candidate => candidate.id === current.relay);
    if (next?.kind !== "agent" || seen.has(next.id)) return;
    seen.add(next.id);
    current = next;
  }
  return current === node ? undefined : current;
}

/** The agent nodes that continue in another node's workspace. The node they continue from starts that workspace, so it doesn't relay. */
export function relayingNodes(nodes: readonly FlowNode[]): Set<string> {
  return new Set(nodes.filter(node => node.kind === "agent" && relaySource(nodes, node)).map(node => node.id));
}

/** A relay node takes its source's configured workspace, which resolves its Agent Profile. It runs in the workspace the source got. */
export function withRelayWorkspaces<T extends FlowNode>(list: readonly T[], scope: readonly FlowNode[] = list): T[] {
  return list.map(node => {
    const source = node.kind === "agent" ? relaySource(scope, node) : undefined;
    return source && source.workspaceId !== (node as WorkNode).workspaceId ? {...node, workspaceId:source.workspaceId} : node;
  });
}

/** Relay continues in one workspace, so its source must be an agent node on the same host that runs before it. */
export function validateRelays(nodes: readonly FlowNode[]) {
  for (const node of nodes) {
    if (node.kind !== "agent" || !node.relay) continue;
    const source = nodes.find(candidate => candidate.id === node.relay);
    if (source?.kind !== "agent") throw Error("「"+node.name+"」的接力节点已不存在，请重新选择");
    if ((node.remote?.hostId ?? "") !== (source.remote?.hostId ?? "")) throw Error("「"+node.name+"」：接力只能沿用同一主机上节点的工作区");
    if (!upstreamAgents(nodes, node.id).some(candidate => candidate.id === source.id))
      throw Error("「"+node.name+"」须排在接力节点「"+source.name+"」之后");
    if (!relaySource(nodes, node)) throw Error("「"+node.name+"」的接力关系形成了循环");
  }
}

export function freeOutputs(node: FlowNode): OutputPort[] {
  if (node.kind === "agent") return node.next.length ? [] : ["next"];
  return (["yes", "no"] as const).filter(port => node[port] === null);
}

export function completedOutput(run: Run, source: FlowNode): OutputPort | undefined {
  const state=run.states[source.id];
  if (state.phase!=="done") return;
  if (source.kind==="agent") return "next";
  if (state.lastExit) return state.lastExit;
  // Runs saved before lastExit recorded the chosen port in the system handoff.
  for (let i=run.messages.length-1;i>=0;i--) {
    const m=run.messages[i];
    if (m.node!==source.id || m.actor!=="system" || (m.visit!==undefined && m.visit!==state.visit)) continue;
    if (m.text.startsWith("是 · ")) return "yes";
    if (m.text.startsWith("否 · ")) return "no";
  }
}

export function validateNodeSettings(n: FlowNode, runnable: boolean, existing?: NodeSettings) {
  if (n.kind === "webhook" && runnable && n.source && n.pullRequest) throw Error("请为「"+n.name+"」选择一种判断来源");
  if (n.kind === "webhook" && n.source && runnable) validateWebhookSource(n.source, n.event);
  if (n.kind !== "agent") return;
  const items=n.deliverables ?? [];
  if (new Set(items.map(item=>item.id)).size !== items.length) throw Error("「"+n.name+"」有重复的交付项 ID");
  if (!runnable) return;
  if (n.worktree?.baseNode) throw Error("请为「"+n.name+"」重新选择项目并填写固定的来源分支 A");
  if (n.worktree?.baseMode==="remote" && !n.worktree.base.trim()) throw Error("请填写有效的来源分支 A");
  if (n.worktree && n.remote?.mode==="new") throw Error("请为「"+n.name+"」选择新建工作树的仓库工作区");
  if (n.relay==="") throw Error("请为「"+n.name+"」选择接力节点");
  if ((n.reuse || n.relay) && n.worktree) throw Error("「"+n.name+"」同时选择了沿用工作区和新建工作树");
  if (n.checkout && (n.worktree || n.reuse || n.relay !== undefined || n.workspaceId || n.remote?.mode === "existing" || n.remote?.projectId))
    throw Error("「"+n.name+"」同时指定了多种执行工作区");
  if (n.worktree?.projectId && n.workspaceId) throw Error("「"+n.name+"」同时指定了多种执行工作区");
  if (!n.prompt.trim()) throw Error("请填写「"+n.name+"」的任务说明");
  if (items.some(item=>!item.name.trim())) throw Error("请为「"+n.name+"」的每个交付项命名");
  for(const {check} of items)if(check?.type==="github-actions" &&
    (!repoPattern.test(check.repo) || !/^\.github\/workflows\/[^/]+\.ya?ml$/.test(check.workflow) || !check.jobs.length || new Set(check.jobs).size!==check.jobs.length))
    throw Error("请填写 GitHub 仓库、工作流文件路径和不重复的必需任务名称");
  const incomplete=items.find(item=>item.check?.type==="command"&&!item.check.program.trim());
  if(incomplete)throw Error("请填写交付项「"+incomplete.name+"」的校验命令");
  for(const item of items)if(item.check?.type==="commit")for(const path of item.check.paths??[]){
    try{scopePath(path);}catch(error){throw Error("交付项「"+item.name+"」："+(error instanceof Error?error.message:String(error)));}
  }
  const legacyProvider=existing?.kind==="agent" && !existing.profileId && existing.provider;
  if (n.remote?.mode==="new" && !n.remote.projectId && !n.checkout) throw Error("请为「"+n.name+"」选择新建工作区所在的工作树");
  if (n.remote?.mode==="existing" && n.remote.projectId) throw Error("「"+n.name+"」的沿用模式须直接选择工作区");
  if (n.remote?.projectId && n.workspaceId) throw Error("「"+n.name+"」同时指定了新建和沿用工作区");
  if (!n.relay && !n.workspaceId && !n.checkout && !n.worktree?.projectId && n.remote?.mode!=="new")
    throw Error("请为「"+n.name+"」选择"+(n.worktree?"新建工作树的项目":"执行工作区"));
  if (!n.profileId && !(legacyProvider && n.provider === legacyProvider)) throw Error("请为「"+n.name+"」选择 Paseo Agent Profile");
}

export function validateDrawingTopology(g: Drawing): void {
  const ids = new Set(g.nodes.map(n => n.id));
  if (g.nodes.length > maxFlowNodes) throw Error("每张图最多支持 "+maxFlowNodes+" 个节点");
  if (ids.size !== g.nodes.length || [...ids].some(k => Object.prototype.hasOwnProperty.call(Object.prototype,k))) throw Error("节点 ID 重复或无效");
  const entries=drawingEntries(g);
  if (new Set(entries).size!==entries.length || entries.some(entry=>!ids.has(entry))) throw Error("起点重复或已不存在");
  for (const n of g.nodes) {
    const ports: OutputPort[] = n.kind === "agent" ? ["next"] : ["yes","no"];
    for (const port of ports) {
      const edges = outputTargets(n,port);
      if (edges.some(target => !ids.has(target))) throw Error(n.name + " 有无效连接");
      if (new Set(edges).size !== edges.length) throw Error(n.name + " 有重复后继");
      if (edges.length > 64) throw Error(n.name+" 的单个出口最多可连接 64 个节点");
      if (n.kind !== "agent" && port !== "next" && !n[port] && edges.length) throw Error(n.name+" 的并行出口缺少首条连接");
    }
  }
}

export function validateDrawing(g: Drawing, runnable = false): void {
  validateDrawingTopology(g);
  for (const node of g.nodes) validateNodeSettings(node, runnable);
  if (!runnable) return;
  const entries=drawingEntries(g);
  if (!entries.length || !g.nodes.some(n => n.kind === "agent" || n.kind === "webhook")) throw Error("请添加任务或 Webhook 节点并指定起点");
  validateRelays(g.nodes);
  for(const node of g.nodes) if(node.kind==="webhook"){
    if (node.pullRequest && !pullRequestInput(g.nodes,node)) throw Error("请为「"+node.name+"」绑定一个上游 GitHub PR 链接交付项");
    if (!node.pullRequest && !node.source) throw Error("请为「"+node.name+"」选择 Webhook 来源");
  }
  const seen = new Set<string>();
  function visit(k: string) { if (!seen.has(k)) { seen.add(k); outputs(g.nodes.find(n => n.id === k)!).forEach(visit); } }
  entries.forEach(visit);
  if (seen.size !== g.nodes.length) throw Error("画布有从起点无法到达的节点");
}
