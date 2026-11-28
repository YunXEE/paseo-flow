import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { artifactSchema, messageActorSchema, nodeSchema, receiptSchema, remotePlacementSchema } from "./flow";

const reference = z.string().min(1).max(160);
const jobIdentity = z.object({
  origin: reference,
  run: reference,
  node: reference,
  visit: z.number().int().positive(),
  agent: z.string().uuid(),
});
const chatMessage=z.object({seq:z.number().int().positive(),by:z.string(),text:z.string()});
const job = jobIdentity.extend({
  name: z.string().min(1).max(100),
  target: remotePlacementSchema,
  task: nodeSchema,
  context: z.array(chatMessage.extend({actor:messageActorSchema.optional()})).max(16),
  after: z.number().int().nonnegative(),
});
const binding = z.object({ workerRun: reference, workspaceId: reference });
const chat=z.array(chatMessage).max(64).optional();
const result = z.discriminatedUnion("phase", [
  z.object({ phase: z.literal("running"), binding, turns: z.array(z.string()),chat }),
  z.object({ phase: z.literal("blocked"), binding: binding.optional(), reason: z.string().min(1),chat }),
  z.object({
    phase: z.literal("done"), binding, summary: z.string().min(1),
    turns: z.array(z.string()),chat,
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
