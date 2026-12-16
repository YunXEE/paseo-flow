import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { crossingSchema, decisionSchema, drawingSchema, executionSchema, messageRefSchema, messageSchema, runSchema } from "./flow";

/** Copies of a run sync only between installations that speak the same protocol and run the same Flow release. */
export const replicaProtocol = 1;
export const flowVersion = "1.7.2";

const host = z.string().min(1).max(160);
const run = z.string().min(1).max(120);
const wireHandoff = z.object({direct:z.record(z.string(),z.number().int().positive()).optional(),agents:z.record(z.string(),z.number().int().positive()), suggestions:z.array(messageRefSchema)}).strict();
// Message numbers differ on each copy. A state names the messages it points to by their author host and number there.
export const wireStateSchema = executionSchema.omit({
  delivery:true, closedThrough:true, replyTo:true, handoff:true, arriving:true, queuedHandoffs:true, remoteStartSeq:true, remoteVisits:true,
}).extend({
  replyTo:messageRefSchema.optional(), handoff:wireHandoff.optional(),
  arriving:z.record(z.string(),z.array(wireHandoff.nullable())).optional(), queuedHandoffs:z.array(wireHandoff.nullable()).optional(),
});
export type WireState = z.infer<typeof wireStateSchema>;
export const wireMessageSchema = messageSchema.pick({
  seq:true, at:true, by:true, actor:true, text:true, node:true, visit:true, suggestion:true, target:true,
  sourceAgentId:true, sourceAgentServerId:true, nativeRecipients:true,
}).extend({replyTo:messageRefSchema.optional()});
export type WireMessage = z.infer<typeof wireMessageSchema>;
export const wireDecisionSchema = decisionSchema.omit({sourceSeq:true}).extend({source:messageRefSchema.optional()});
export type WireDecision = z.infer<typeof wireDecisionSchema>;
// Only the starting host edits the graph. Its copy sends the graph with every revision.
const headSchema = z.object({
  home:host, hosts:z.array(host).min(2).max(16), owners:z.record(z.string(),host), graphRevision:z.number().int().nonnegative(),
  graph:drawingSchema, graphEdits:runSchema.shape.graphEdits, extensions:runSchema.shape.extensions, started:z.string(),
}).strict();
export const replicaPayloadSchema = z.object({
  protocol:z.number().int(), version:z.string(), run, from:host,
  head:headSchema.optional(),
  status:runSchema.shape.status, ended:z.string().nullable(),
  // The states of the nodes the sending host runs, its crossings, and the crossings it has applied.
  states:z.record(z.string(),wireStateSchema), crossings:z.array(crossingSchema), applied:z.array(z.string()),
  decisions:z.array(wireDecisionSchema), deletedDecisions:z.array(z.string()),
  // From the starting host: its settings, and the 声明占用 it arbitrated.
  options:runSchema.shape.options, claims:runSchema.shape.claims,
  // The sending host's own messages after what the receiving host already has.
  journal:z.array(wireMessageSchema).max(200),
}).strict();
export type ReplicaPayload = z.infer<typeof replicaPayloadSchema>;
const update = z.object({run, peer:host, payload:replicaPayloadSchema, hash:z.string(), journal:z.number().int().nonnegative(), more:z.boolean()});
export type ReplicaUpdate = z.infer<typeof update>;

export const peerInfoRpc = defineRpc({ name:"flow.peer-info", input:z.object({}).strict(),
  output:z.object({host, version:z.string(), protocol:z.number().int()}) });
/** What this host has for each connected peer. Empty when every peer already has the latest copy. */
export const replicaPullRpc = defineRpc({ name:"flow.replica-pull", input:z.object({peers:z.array(host).max(16)}).strict(),
  output:z.array(update) });
export const replicaPushRpc = defineRpc({ name:"flow.replica-push", input:replicaPayloadSchema, output:z.boolean() });
export const replicaAckRpc = defineRpc({ name:"flow.replica-ack",
  input:z.object({run, peer:host, hash:z.string(), journal:z.number().int().nonnegative()}).strict(), output:z.boolean() });
