import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const id = z.string().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/);

/** The name 领航员 writes under in the chat. Its own lines never count as progress of the run. */
export const navigatorName = "领航员";

/** A node session whose last turn failed. `turns` and `at` tell one failure from the next. */
const stopSchema = z.object({
  visit:z.number().int(), turns:z.number().int(), at:z.string(), provider:z.string(), model:z.string(), error:z.string(),
  /** It stopped on a usage limit. */
  quota:z.boolean(),
  /** When Flow wakes it: after the limit resets, or a little after an error that isn't a limit. */
  until:z.string(),
  /** Whether Flow woke it from this failure, and how often it did without the session finishing a turn since. */
  sent:z.boolean().optional(), tries:z.number().int().nonnegative(),
  /** It kept failing after Flow woke it. Flow leaves it to the user. */
  held:z.boolean().optional(),
});
export type NavigatorStop = z.infer<typeof stopSchema>;

export const restSchema = z.object({ kind:z.enum(["user", "quota", "quiet"]), nodes:z.array(id), until:z.string().optional() });
export type NavigatorRest = z.infer<typeof restSchema>;

/**
 * How a run stands. attention: an agent has a problem, such as drifting from its goal. blocked: something can't move on,
 * which includes 领航员 itself, for example on a usage limit.
 */
export const navigatorStatuses = ["normal", "attention", "blocked"] as const;
export type NavigatorStatus = typeof navigatorStatuses[number];

export const navigatorStateSchema = z.object({
  beats:z.number().int().nonnegative().default(0), beatAt:z.string().optional(),
  /** What the run looked like at the last heartbeat, how many heartbeats found it unchanged, and the last chat message they covered. */
  signature:z.string().optional(), quiet:z.number().int().nonnegative().default(0), seq:z.number().int().nonnegative().default(0),
  asleep:restSchema.extend({since:z.string()}).optional(),
  stops:z.record(z.string(), stopSchema).default({}),
  /** The session that checks direction, the profile it was made from, and the last check it was given. */
  profileId:z.string().optional(), agentId:z.string().optional(), workspaceId:z.string().optional(), sessions:z.number().int().nonnegative().default(0),
  check:z.object({ number:z.number().int().positive(), at:z.string(), seq:z.number().int().nonnegative(), signature:z.string(), reported:z.boolean() }).optional(),
  /** What the last report found. A block rests on the nodes in `still` and is out of date once they have all moved. */
  found:z.object({ status:z.enum(navigatorStatuses), still:z.record(z.string(), z.string()).optional() }).optional(),
  /** The profile 领航员 can't check with: its session's last turn failed, or a check could not start. */
  down:z.string().optional(),
});
export type NavigatorState = z.infer<typeof navigatorStateSchema>;

/** What a node in progress is doing, for the log. */
export const watchedStates = ["starting", "running", "idle", "error", "quota", "reply", "input", "delivery", "decision", "blocked", "event"] as const;
export type WatchedState = typeof watchedStates[number];

export const navigatorReportSchema = z.object({
  summary:z.string().trim().min(1).max(4000),
  concerns:z.array(z.object({ node:id, concern:z.string().trim().min(1).max(2000) }).strict()).max(16),
}).strict();
export type NavigatorReport = z.infer<typeof navigatorReportSchema>;

export const navigatorEntrySchema = z.object({
  at:z.string(),
  /** beat: a heartbeat. sleep: the heartbeat after which it rests. report: what the checking session answered. */
  kind:z.enum(["beat", "sleep", "report"]),
  /** The first heartbeat after a rest. */
  resumed:z.boolean().optional(),
  done:z.number().int().optional(), total:z.number().int().optional(),
  nodes:z.array(z.object({ id, name:z.string(), state:z.enum(watchedStates), host:z.string().optional(), since:z.string().optional(),
    /** When Flow wakes the session, and the error it stopped on. */
    until:z.string().optional(), error:z.string().optional() })).optional(),
  quota:z.array(z.object({ name:z.string(), window:z.string(), remaining:z.number(), resetsAt:z.string().optional() })).optional(),
  /** What Flow wrote in the chat as 领航员 since the last heartbeat. */
  actions:z.array(z.string()).optional(),
  /** Why no check was sent, and the number of an earlier check that ended without a report. */
  problem:z.string().optional(), missed:z.number().int().positive().optional(),
  rest:restSchema.optional(),
  check:z.number().int().positive().optional(), report:navigatorReportSchema.optional(),
  /** How the run stood when the report came in. */
  status:z.enum(navigatorStatuses).optional(),
});
export type NavigatorEntry = z.infer<typeof navigatorEntrySchema>;

/** The log of the host that started the run, newest first. */
export const navigatorLogRpc = defineRpc({ name:"flow.navigator-log",
  input:z.object({ run:id, limit:z.number().int().min(1).max(2000) }).strict(),
  output:z.object({ entries:z.array(navigatorEntrySchema), more:z.boolean(), enabled:z.boolean(), minutes:z.number(), next:z.string().optional(),
    asleep:navigatorStateSchema.shape.asleep, checks:z.boolean() }) });
