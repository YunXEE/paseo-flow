import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const nullableNumber = z.number().finite().nonnegative().nullable();
export const PowerSchema = z.object({
  acConnected: z.boolean().nullable(), hasBattery: z.boolean().nullable(),
  charging: z.boolean().nullable(), percent: z.number().min(0).max(100).nullable(),
});
export const AsusSensorsSchema = z.object({
  cpuTemperature: nullableNumber, cpuFanRpm: nullableNumber, gpuFanRpm: nullableNumber,
});
export const ProcessSchema = z.object({
  pid: z.number().int(), parentPid: z.number().int(), name: z.string(),
  cpu: nullableNumber, memoryBytes: z.number().nonnegative(),
  started: z.string(), inherited: z.boolean(),
});
export const GroupSchema = z.object({
  id: z.string(), label: z.string(), category: z.enum(["agent", "rider", "unity", "paseo"]),
  cpu: nullableNumber, memoryBytes: z.number().nonnegative(),
  processes: z.array(ProcessSchema),
});
export const GpuSchema = z.object({
  name: z.string(), utilization: nullableNumber, usedBytes: nullableNumber,
  totalBytes: nullableNumber, temperature: nullableNumber,
});
export const SnapshotSchema = z.object({
  hostId: z.string(), hostname: z.string(), platform: z.literal("win32"),
  cpuModel: z.string(), logicalCores: z.number().int(), sampledAt: z.number(),
  cpu: nullableNumber, memoryUsed: z.number().nonnegative(), memoryTotal: z.number().positive(),
  power: PowerSchema, sensors: AsusSensorsSchema,
  processCount: z.number().int(), groups: z.array(GroupSchema),
  networks: z.array(z.object({ name: z.string(), rx: nullableNumber, tx: nullableNumber })),
  disks: z.array(z.object({ name: z.string(), totalBytes: z.number(), freeBytes: z.number() })),
  gpus: z.array(GpuSchema), warnings: z.array(z.string()),
  history: z.array(z.object({ at: z.number(), cpu: nullableNumber, memory: z.number() })),
  collectionMs: z.number().nonnegative(),
});
export const SessionSchema = z.object({
  id: z.string(), title: z.string(), provider: z.string(), status: z.string(),
  needsAttention: z.boolean(),
});
export const monitorRpc = defineRpc({
  name: "pulse.snapshot", input: z.object({}),
  output: z.object({ host: SnapshotSchema, agents: z.array(SessionSchema), agentError: z.string().nullable() }),
});
export type ProcessInfo = z.infer<typeof ProcessSchema>;
export type ProcessGroup = z.infer<typeof GroupSchema>;
export type GpuInfo = z.infer<typeof GpuSchema>;
export type HostSnapshot = z.infer<typeof SnapshotSchema>;
export type AgentSession = z.infer<typeof SessionSchema>;
export type PowerState = z.infer<typeof PowerSchema>;
export type AsusSensors = z.infer<typeof AsusSensorsSchema>;
