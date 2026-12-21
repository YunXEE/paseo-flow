import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { flowOptionsSchema } from "./flow-settings";
import { suggestedSubagentsSchema } from "./flow";
import { artifactSchema, chatTargetSchema, decisionSchema, maintainerRequestText, messageActorSchema, nodeSchema, pendingSubmissionSchema, receiptSchema, remotePlacementSchema } from "./flow";

const reference = z.string().min(1).max(160);
const jobIdentity = z.object({
  origin: reference,
  run: reference,
  node: reference,
  visit: z.number().int().positive(),
  agent: z.string().uuid(),
});
const seq=z.number().int().nonnegative();
const chatMessage=z.object({seq:seq.positive(),by:z.string(),text:z.string(),target:chatTargetSchema.optional(),replyTo:seq.positive().optional()});
const job = jobIdentity.extend({
  name: z.string().min(1).max(100),
  goal:z.string().max(4000).optional(), suggestedSubagents:suggestedSubagentsSchema.optional(),
  review:flowOptionsSchema.pick({reviewEnabled:true,reviewMinutes:true}).optional(),
  target: remotePlacementSchema,
  task: nodeSchema,
  retryNote: z.string().min(1).max(4000).optional(),
  context: z.array(chatMessage.extend({
    actor:messageActorSchema.optional(),
    // Older workers only relay 'target'. An origin dispatching through Paseo sends 'nativeTarget' instead.
    nativeTarget:chatTargetSchema.optional(),
    sourceAgentId:reference.optional(),sourceAgentServerId:reference.optional(),
  })),
  // Accepted origin message sequences for this recipient and visit; may arrive after the journal cursor advances.
  nativeDelivered:z.array(seq.positive()).optional(),
  contextThrough:seq.optional(),
  decisions:z.array(decisionSchema).optional(), decisionRevision:seq.optional(), ackDecisions:z.array(reference).optional(),
  members:z.array(z.object({id:reference,name:z.string(),agent:reference.optional()})).optional(),
  memberSessionsKnown:z.boolean().optional(),
  neighborhood:z.object({previous:z.array(z.string()),next:z.array(z.string()),from:z.string().optional()}).optional(),
  humanSuccessors:z.boolean().optional(), approveSubmission:reference.optional(),
  after: z.number().int().nonnegative(),
});
const binding = z.object({ workerRun: reference, workspaceId: reference });
const chat=z.array(chatMessage.extend({nativeRecipients:z.record(reference,reference).optional()})).max(64).optional();
const progress={chat, contextSeq:seq.optional(), resultSeq:seq.optional(), replyTo:seq.optional(),
  decisions:z.array(decisionSchema).optional(), archived:z.boolean().optional()};
const result = z.discriminatedUnion("phase", [
  z.object({ phase: z.literal("running"), binding, turns: z.array(z.string()),...progress }),
  z.object({ phase: z.literal("blocked"), binding: binding.optional(), reason: z.string().min(1),requiredAction:maintainerRequestText.optional(),...progress }),
  z.object({ phase: z.literal("waiting"), binding, reason:z.string().min(1), turns:z.array(z.string()),
    pendingSubmission:pendingSubmissionSchema.optional(),...progress }),
  z.object({
    phase: z.literal("done"), binding, summary: z.string().min(1), confirmedSubmission:reference.optional(),
    turns: z.array(z.string()),...progress,
    receipts: z.array(receiptSchema).max(64),
    commits: z.array(z.object({ hash: z.string().regex(/^[0-9a-f]{40,64}$/i), cwd: z.string(), visit: z.number().int().positive() })),
    artifacts: z.array(artifactSchema),
  }),
]);

export type RemoteJob = z.infer<typeof job>;
export type RemoteResult = z.infer<typeof result>;
const archive=z.object({identity:jobIdentity,hostId:reference,workerRun:reference});
export type RemoteArchive = z.infer<typeof archive>;
export const remotePendingRpc = defineRpc({
  name: "flow.remote-pending",
  input: z.object({ origin: reference }),
  output: z.object({jobs:z.array(job),archives:z.array(archive)}),
});
export const remoteWorkerRpc = defineRpc({ name: "flow.remote-worker", input: job, output: result });
export const remoteResultRpc = defineRpc({
  name: "flow.remote-result",
  input: z.object({ identity: jobIdentity, hostId: reference, result }),
  output: z.boolean(),
});
export const remoteArtifactRpc = defineRpc({
  name: "flow.remote-artifact",
  input: z.object({ run: reference, sha: artifactSchema.shape.sha, offset: z.number().int().nonnegative() }),
  output: z.object({ chunk: z.string(), next: z.number(), total: z.number() }),
});
export const remoteArchiveRpc = defineRpc({ name:"flow.remote-archive", input:archive, output:z.boolean() });
export const remoteArchiveResultRpc = defineRpc({ name:"flow.remote-archive-result", input:archive, output:z.boolean() });
