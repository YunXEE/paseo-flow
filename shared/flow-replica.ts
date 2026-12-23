import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { crossingSchema, decisionSchema, drawingSchema, executionSchema, messageRefSchema, messageSchema, runSchema } from "./flow";

/** Protocol compatibility is mandatory even when the Git installation permits different releases. */
export const replicaProtocol = 1;
export const flowVersion = "1.8.1";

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
  sourceAgentId:true, sourceAgentServerId:true, nativeRecipients:true, autoReview:true,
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
  // The graph the sending host works by. A copy with an earlier graph waits for the starting host's before it takes this.
  graphRevision:z.number().int().nonnegative().optional(),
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
  output:z.object({host, version:z.string(), protocol:z.number().int(), development:z.boolean().optional()}) });
/** What this host has for each connected peer. Empty when every peer already has the latest copy. */
export const replicaPullRpc = defineRpc({ name:"flow.replica-pull", input:z.object({peers:z.array(host).max(16)}).strict(),
  output:z.array(update) });
export const replicaPushRpc = defineRpc({ name:"flow.replica-push", input:replicaPayloadSchema, output:z.boolean() });
export const replicaAckRpc = defineRpc({ name:"flow.replica-ack",
  input:z.object({run, peer:host, hash:z.string(), journal:z.number().int().nonnegative()}).strict(), output:z.boolean() });

// The peer still validates its own schema. Never drop delivery criteria or manual approvals.
export type PeerInfo={host:string;version:string;protocol:number;development?:boolean};
export function canSync(peer:Pick<PeerInfo,"version"|"protocol">,development=false){
  return peer.protocol===replicaProtocol && (peer.version===flowVersion ||
    (development && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(peer.version)));
}

export function payloadForPeer(payload:ReplicaPayload,peer:PeerInfo,development:boolean):ReplicaPayload {
  if(!canSync(peer,development))throw Error("Incompatible Flow version or protocol");
  if(peer.version===flowVersion)return payload;
  // Releases before 1.8.1 parse the payload strictly and don't know the sender's graph revision.
  const {graphRevision,...earlier}=payload;
  if(peer.development)return earlier;
  // 1.7.1 strictly parses both of these records and predates direct input references.
  // Keep the original payload, hash and local handoff intact for newer peers.
  const wire:ReplicaPayload={...earlier,version:peer.version};
  if(peer.version!=="1.7.1")return wire;
  const legacy=(h:NonNullable<WireState["handoff"]>)=>({agents:h.agents,suggestions:h.suggestions});
  const queue=(items:(WireState["handoff"]|null)[])=>items.map(h=>h?legacy(h):null);
  wire.states=Object.fromEntries(Object.entries(payload.states).map(([id,s])=>[id,{
    ...s,handoff:s.handoff && legacy(s.handoff),
    arriving:s.arriving && Object.fromEntries(Object.entries(s.arriving).map(([key,items])=>[key,queue(items)])),
    queuedHandoffs:s.queuedHandoffs && queue(s.queuedHandoffs)
  }]));
  wire.crossings=payload.crossings.map(({direct,...rest})=>rest);
  return wire;
}
