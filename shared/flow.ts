import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { validateWebhookSource, webhookSourceSchema } from "./external-webhook";

const id = z.string().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/);
export const units = ["ns", "us", "ms", "s", "B", "KiB", "MiB", "GiB", "count", "fps", "%"] as const;
export const unitSchema = z.enum(units);
export const ruleSchema = z.object({
  mode: z.enum(["decrease", "increase", "atMost", "atLeast"]),
  threshold: z.number().finite(), unit: unitSchema, file: z.string().max(512),
});
export const sampleSchema = z.object({ value: z.number().finite(), unit: unitSchema });
export const evidenceSchema = z.object({ baseline: sampleSchema.optional(), current: sampleSchema });
export type Rule = z.infer<typeof ruleSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;

const coordinate = z.number().int().min(-1_000_000).max(1_000_000);
const common = { id, name: z.string().trim().min(1).max(100), x: coordinate, y: coordinate };
const suffixes=z.array(z.string().min(1).max(64)).max(64).optional();
export const deliveryCheckSchema=z.discriminatedUnion("type",[
  z.object({type:z.literal("file"),extensions:suffixes,text:z.boolean().optional()}).strict(),
  z.object({type:z.literal("url"),extensions:suffixes}).strict(),
  z.object({type:z.literal("commit")}).strict(),
  z.object({type:z.literal("command"),program:z.string().max(512),args:z.array(z.string().max(2048)).max(64).default([])}).strict(),
]);
export type DeliveryCheck=z.infer<typeof deliveryCheckSchema>;
export const checkLabels={file:"本地文件",url:"网页链接",commit:"Git Commit",command:"命令行"} as const;
export const newItemId=()=>"item-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,11);
export const deliveryItemSchema = z.object({ id:id.default(newItemId), name:z.string().max(160), des:z.string().max(4000).default(""),
  check:deliveryCheckSchema.optional() }).strict();
export type DeliveryItem = z.infer<typeof deliveryItemSchema>;
export const submittedItemSchema = z.object({ itemId:id, value:z.string().trim().min(1).max(8000) });
export type SubmittedItem = z.infer<typeof submittedItemSchema>;
const receiptSchema = z.object({ itemId:id, visit:z.number().int(), value:z.string(), sha256:z.string().optional(), bytes:z.number().optional() });
export type Receipt = z.infer<typeof receiptSchema>;
const profileChoiceSchema = z.object({ id:z.string(), name:z.string(), provider:z.string(), model:z.string().optional(),
  modeId:z.string().optional(), thinkingOptionId:z.string().optional() });
export type ProfileChoice = z.infer<typeof profileChoiceSchema>;
const launchProfileSchema = profileChoiceSchema.extend({ model:z.string(), options:z.record(z.string(),z.unknown()).optional() });
export type LaunchProfile = z.infer<typeof launchProfileSchema>;
// Older drawings and in-flight runs contain only provider. New drawings bind a native profile ID.
const joinSchema = z.enum(["any", "all"]);
const workSchema = z.object({ ...common, kind: z.literal("agent"), workspaceId: z.string().max(160), provider: z.string().max(180).optional(),
  profileId:z.string().optional(), deliverables:z.array(deliveryItemSchema).max(64).optional(),
  prompt: z.string().max(14000), skill: z.string().max(240), join: joinSchema, next: z.array(id).max(64) });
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
export const nodeSchema = z.discriminatedUnion("kind", [
  workSchema, z.object({ ...decision, kind: z.literal("human") }), z.object({ ...decision, kind: z.literal("metric"), rule: ruleSchema }),
  z.object({ ...decision, kind: z.literal("webhook"), event: webhookMode, source: webhookSourceSchema.optional() }),
]);
export type FlowNode = z.infer<typeof nodeSchema>;
export type WorkNode = z.infer<typeof workSchema>;
export const maxFlowNodes = 100;
const outputSchema = z.enum(["next", "yes", "no"]);
export type OutputPort = z.infer<typeof outputSchema>;
const attachmentSchema = z.object({ source:id, port:outputSchema });
export type Attachment = z.infer<typeof attachmentSchema>;
const linkSchema = attachmentSchema.extend({target:id}).strict();
const moveSchema = z.object({node:id, fromX:coordinate, fromY:coordinate, x:coordinate, y:coordinate}).strict();
export const runGraphEditSchema = z.object({
  request:id, nodes:z.array(nodeSchema).max(maxFlowNodes), links:z.array(linkSchema).max(maxFlowNodes * 128), moves:z.array(moveSchema).max(maxFlowNodes),
}).strict();
export type RunGraphEdit = z.infer<typeof runGraphEditSchema>;
export const drawingSchema = z.object({ id, project: id, name: z.string().trim().min(1).max(100), revision: z.number().int().nonnegative(),
  entry: id.nullable(), nodes: z.array(nodeSchema).max(maxFlowNodes) });
export type Drawing = z.infer<typeof drawingSchema>;
const messageSchema = z.object({ seq: z.number().int(), at: z.string(), by: z.string(), actor: z.enum(["user", "agent", "system"]), text: z.string(), node: z.string().nullable(), visit: z.number().int().positive().optional() });
export type Message = z.infer<typeof messageSchema>;
export const artifactSchema=z.object({sha:z.string().regex(/^[0-9a-f]{64}$/),name:z.string(),path:z.string(),mime:z.string(),bytes:z.number().int().nonnegative(),visit:z.number().int()});
export type Artifact=z.infer<typeof artifactSchema>;
const executionSchema = z.object({ receipts:z.array(receiptSchema).default([]), artifacts:z.array(artifactSchema).default([]), phase: z.enum(["pending", "running", "blocked", "done"]), visit: z.number().int(), agentId: z.string().nullable(),
  turns: z.array(z.string()), nullTurnOpen: z.boolean(), launch: z.enum(["none", "needed", "sending"]), delivery: z.number().int(),
  reason: z.string(), result: z.string(), arrivals: z.record(z.string(), z.number().int()), queued: z.number().int(),
  from: z.string().nullable(), joinWaiting:z.boolean().optional(), lastExit:outputSchema.optional(), webhook: z.object({key:z.string().uuid(), accepted:localWebhookEventSchema.optional(), since:z.string().optional()}).optional(),
  archived: z.boolean(), commits: z.array(z.object({ hash:z.string(), cwd:z.string(), visit:z.number().int() })).default([]) });
export type Execution = z.infer<typeof executionSchema>;
export const joinWaitReason = "汇合还缺前驱交付，请核对所选路径";
export function isWaitingForJoin(state: Execution): boolean {
  // Earlier runs recorded the pending arrivals and the reason without a dedicated flag.
  return state.phase === "blocked" && (state.joinWaiting ?? (state.reason === joinWaitReason && Object.values(state.arrivals).some(Boolean)));
}
export const runSchema = z.object({ id, graph: drawingSchema, profiles:z.array(launchProfileSchema).optional(), workspaceId: z.string(), cwd: z.string(), started: z.string(),
  extensions:z.array(attachmentSchema.extend({node:id})).optional(),
  graphEdits:z.array(z.object({request:id, signature:z.string(), nodes:z.array(id), links:z.array(linkSchema)})).optional(),
  webhookReceipts:z.array(z.object({ path:z.string(), delivery:z.string(), fingerprint:z.string() })).optional(),
  status: z.enum(["active", "ready", "closing", "closed"]), ended: z.string().nullable(), states: z.record(z.string(), executionSchema),
  messages: z.array(messageSchema), descendants: z.array(z.string()), archivePending: z.array(z.string()), archiveScanned: z.boolean(),
  error: z.string(), launchKey: z.string() });
export type Run = z.infer<typeof runSchema>;
export const dbSchema = z.object({ version: z.literal(1), portGridAligned: z.literal(true).optional(), drawings: z.array(drawingSchema), runs: z.array(runSchema) });
export type Database = z.infer<typeof dbSchema>;
export const profilesRpc = defineRpc({ name:"flow.profiles", input:z.object({}), output:z.array(profileChoiceSchema) });
export const catalogRpc = defineRpc({ name:"flow.workspaces", input:z.object({}), output:z.array(z.object({id:z.string(), project:z.string(), projectName:z.string(), name:z.string(), cwd:z.string()})) });
const runSummarySchema = z.object({ id, flow:id, project:z.string(), workspaceId:z.string(), name:z.string(), status:runSchema.shape.status,
  started:z.string(), completed:z.number().int(), total:z.number().int(), decisions:z.number().int() });
export type RunSummary = z.infer<typeof runSummarySchema>;
export const listFlows = defineRpc({ name:"flow.list", input:z.object({ project:z.string().optional() }), output:z.object({
  drawings:z.array(drawingSchema), runs:z.array(runSummarySchema) }) });
export const saveFlow = defineRpc({ name:"flow.save", input:drawingSchema, output:drawingSchema });
export const startFlow = defineRpc({ name:"flow.start", input:z.object({ flow:id, revision:z.number().int(), workspaceId:z.string(), request:id }), output:z.object({ id }) });
export const getRun = defineRpc({ name:"flow.run", input:z.object({ run:id }), output:runSchema });
export const appendRunNode = defineRpc({ name:"flow.append", input:attachmentSchema.extend({run:id,node:nodeSchema}).strict(), output:z.object({node:id}) });
export const applyRunGraph = defineRpc({ name:"flow.apply-graph", input:runGraphEditSchema.extend({run:id}), output:z.object({run:id}) });
export const artifactRpc=defineRpc({name:"flow.artifact",input:z.object({run:id,sha:artifactSchema.shape.sha,offset:z.number().int().nonnegative()}),output:z.object({chunk:z.string(),next:z.number(),total:z.number()})});
export const humanAction = defineRpc({ name:"flow.action", input:z.object({ run:id, node:id, visit:z.number().int(),
  action:z.enum(["yes","no","retry"]) }), output:z.boolean() });
export const localWebhook = defineRpc({ name:"flow.local-webhook",
  input:z.object({ run:id, node:id, visit:z.number().int().positive(), event:localWebhookEventSchema.optional() }).strict(),
  output:webhookReplySchema.partial().extend({ url:z.string().url() }) });
export const webhookIntegration = defineRpc({ name:"flow.webhook-integration",
  input:z.object({run:id,node:id,visit:z.number().int().positive(),action:z.enum(["details","secret","check"]).optional()}).strict(),
  output:z.object({url:z.string().url(),secret:z.string().optional(),detail:z.string().optional(),result:z.enum(["yes","no","ignored"]).optional()}) });
export type WebhookIntegrationReply = z.infer<typeof webhookIntegration.output>;
export const sendChat = defineRpc({ name:"flow.chat", input:z.object({ run:id, text:z.string().trim().min(1).max(8000) }), output:z.boolean() });
export const closeRun = defineRpc({ name:"flow.close", input:z.object({ run:id }), output:z.boolean() });
export const badgesRpc = defineRpc({ name:"flow.badges", input:z.object({}), output:z.array(z.object({ agent:z.string(), node:z.string(),
  tag:z.string(), run:z.string(), round:z.number().int(), phase:executionSchema.shape.phase, action:z.string(), workspace:z.string() })) });
export type Badge = z.infer<typeof badgesRpc.output>[number];

export function outputTargets(node: FlowNode, port: OutputPort): string[] {
  if (node.kind === "agent") return port === "next" ? node.next : [];
  if (port === "next") return [];
  const first = node[port], rest = node.parallel?.[port] ?? [];
  return first ? [first, ...rest] : [...rest];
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

export function validateNodeSettings(n: FlowNode, runnable: boolean) {
  if (n.kind === "webhook" && n.source && runnable) validateWebhookSource(n.source, n.event);
  if (n.kind === "metric" && runnable && !n.rule.file.trim()) throw Error("请为「" + n.name + "」填写测试结果 JSON 的相对路径");
  if (n.kind !== "agent") return;
  const items=n.deliverables ?? [];
  if (new Set(items.map(item=>item.id)).size !== items.length) throw Error("「"+n.name+"」有重复的交付项 ID");
  if (!runnable) return;
  if (!n.prompt.trim()) throw Error("请填写「"+n.name+"」的任务说明");
  if (items.some(item=>!item.name.trim())) throw Error("请为「"+n.name+"」的每个交付项命名");
  const incomplete=items.find(item=>item.check?.type==="command"&&!item.check.program.trim());
  if(incomplete)throw Error("请填写交付项「"+incomplete.name+"」的校验命令");
  if (!n.workspaceId || !n.profileId) throw Error("请为「"+n.name+"」选择 Workspace 和 Paseo Agent Profile");
}

export function validateDrawingTopology(g: Drawing, checkAutomaticLoops = true): void {
  const ids = new Set(g.nodes.map(n => n.id));
  if (g.nodes.length > maxFlowNodes) throw Error("每张图最多支持 "+maxFlowNodes+" 个节点");
  if (ids.size !== g.nodes.length || [...ids].some(k => Object.prototype.hasOwnProperty.call(Object.prototype,k))) throw Error("节点 ID 重复或无效");
  if (g.entry !== null && !ids.has(g.entry)) throw Error("起点已不存在");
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
  if (!checkAutomaticLoops) return;
  const checked = new Set<string>();
  function metricLoop(n: FlowNode, path: Set<string>) {
    if (n.kind !== "metric" || checked.has(n.id)) return;
    if (path.has(n.id)) throw Error("自动判断回路需要经过 Agent 或人工判断");
    path.add(n.id); for (const k of outputs(n)) metricLoop(g.nodes.find(i => i.id === k)!, path);
    path.delete(n.id); checked.add(n.id);
  }
  g.nodes.forEach(n => metricLoop(n, new Set()));
}

export function validateDrawing(g: Drawing, runnable = false): void {
  validateDrawingTopology(g, runnable);
  for (const node of g.nodes) validateNodeSettings(node, runnable);
  if (!runnable) return;
  if (!g.entry || !g.nodes.some(n => n.kind === "agent" || n.kind === "webhook")) throw Error("请添加任务或 Webhook 节点并指定起点");
  const seen = new Set<string>();
  function visit(k: string) { if (!seen.has(k)) { seen.add(k); outputs(g.nodes.find(n => n.id === k)!).forEach(visit); } }
  visit(g.entry);
  if (seen.size !== g.nodes.length) throw Error("画布有从起点无法到达的节点");
}

const scales: Record<z.infer<typeof unitSchema>, [string, number]> = {
  ns:["time",0.000001], us:["time",0.001], ms:["time",1], s:["time",1000], B:["bytes",1], KiB:["bytes",1024],
  MiB:["bytes",1048576], GiB:["bytes",1073741824], count:["count",1], fps:["fps",1], "%":["percent",1],
};
export function evaluate(rule: Rule, data: Evidence): { yes: boolean; detail: string } {
  const { current, baseline } = data;
  const percent = rule.mode === "decrease" || rule.mode === "increase";
  const targetUnit = percent ? baseline?.unit : rule.unit;
  if (!targetUnit || scales[targetUnit][0] !== scales[current.unit][0]) throw Error("需要基线，且计量单位必须可换算");
  const value = current.value * scales[current.unit][1] / scales[targetUnit][1];
  if (!percent) return { yes: rule.mode === "atMost" ? value <= rule.threshold : value >= rule.threshold,
    detail: value.toFixed(3) + " " + targetUnit + (rule.mode === "atMost" ? " ≤ " : " ≥ ") + rule.threshold + " " + targetUnit };
  if (!baseline || baseline.value <= 0 || rule.threshold < 0) throw Error("百分比判断需要正基线与非负阈值");
  const change = (value - baseline.value) / baseline.value * 100 * (rule.mode === "decrease" ? -1 : 1);
  return { yes: change >= rule.threshold, detail: baseline.value + baseline.unit + " → " + current.value + current.unit + "，" +
    (rule.mode === "decrease" ? "降低 " : "提高 ") + change.toFixed(2) + "%，目标 ≥ " + rule.threshold + "%" };
}
