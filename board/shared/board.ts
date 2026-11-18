import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const DEFAULT_BOARD_REPO = "";
export const BOARD_DATA_FILE = "board.json";

export const STAGES = ["plan", "explore", "build", "review", "blocked", "done"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  plan: "待规划",
  explore: "方案探索",
  build: "实施中",
  review: "待验收",
  blocked: "阻塞",
  done: "已完成",
};

export const PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PRIORITY_LABELS: Record<Priority, string> = {
  P0: "本周必须",
  P1: "下一步",
  P2: "常规",
  P3: "以后",
};

export const MilestoneSchema = z.object({
  id: z.string(),
  title: z.string().default(""),
  done: z.boolean().default(false),
});

export const LinkSchema = z.object({
  id: z.string(),
  label: z.string().default(""),
  url: z.string().default(""),
});

export const BoardSystemSchema = z.object({
  id: z.string(),
  name: z.string(),
  projectId: z.string().nullable().default(null),
  projectName: z.string().default(""),
  workspaceIds: z.array(z.string()).default([]),
  agentIds: z.array(z.string()).default([]),
  stage: z.enum(STAGES).default("plan"),
  priority: z.enum(PRIORITIES).default("P2"),
  progressDone: z.number().int().min(0).default(0),
  progressTotal: z.number().int().min(0).default(0),
  next: z.string().default(""),
  blocker: z.string().default(""),
  notes: z.string().default(""),
  repoPath: z.string().default(""),
  branch: z.string().default(""),
  milestones: z.array(MilestoneSchema).default([]),
  links: z.array(LinkSchema).default([]),
  order: z.number().default(0),
  createdAt: z.string().default(""),
  updatedAt: z.string().default(""),
  updatedBy: z.string().default(""),
});

export const BoardEdgeSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  label: z.string().default(""),
});

export const BoardSchema = z.object({
  version: z.literal(1),
  title: z.string().default("系统画板"),
  projectId: z.string().nullable().default(null),
  systems: z.array(BoardSystemSchema).default([]),
  edges: z.array(BoardEdgeSchema).default([]),
  updatedAt: z.string().default(""),
});

export type Board = z.infer<typeof BoardSchema>;
export type BoardSystem = z.infer<typeof BoardSystemSchema>;
export type BoardEdge = z.infer<typeof BoardEdgeSchema>;

export const GitCommitSchema = z.object({
  hash: z.string(),
  shortHash: z.string(),
  date: z.string(),
  author: z.string(),
  subject: z.string(),
});

export const GitStateSchema = z.object({
  repoPath: z.string(),
  dataPath: z.string(),
  branch: z.string().nullable().default(null),
  head: z.string().nullable().default(null),
  dirty: z.boolean().default(false),
  remote: z.string().nullable().default(null),
  error: z.string().nullable().default(null),
  lastCommit: GitCommitSchema.nullable().default(null),
});

export const WorkspaceDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string().nullable().default(null),
  projectId: z.string(),
  projectName: z.string(),
  cwd: z.string(),
  kind: z.string(),
  status: z.string(),
  activityAt: z.string().nullable().default(null),
  lastUserMessageAt: z.string().nullable().default(null),
  labels: z.array(z.string()).default([]),
  branch: z.string().nullable().default(null),
  dirty: z.boolean().nullable().default(null),
  ahead: z.number().nullable().default(null),
  behind: z.number().nullable().default(null),
  additions: z.number().nullable().default(null),
  deletions: z.number().nullable().default(null),
});

export const AgentDtoSchema = z.object({
  id: z.string(),
  workspaceId: z.string().nullable().default(null),
  title: z.string().nullable().default(null),
  provider: z.string(),
  model: z.string().nullable().default(null),
  status: z.string(),
  requiresAttention: z.boolean().default(false),
  attentionReason: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastUserMessageAt: z.string().nullable().default(null),
  archivedAt: z.string().nullable().default(null),
});

export const ProjectDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  rootPath: z.string(),
  kind: z.string(),
});

export const TurnSchema = z.object({
  at: z.string(),
  role: z.enum(["user", "assistant"]),
  preview: z.string(),
});

export type Turn = z.infer<typeof TurnSchema>;

export const TurnsResultSchema = z.object({
  turns: z.record(z.string(), z.array(TurnSchema)),
  errors: z.record(z.string(), z.string()).default({}),
});

export type TurnsResult = z.infer<typeof TurnsResultSchema>;

export const BoardSnapshotSchema = z.object({
  board: BoardSchema,
  revision: z.string(),
  git: GitStateSchema,
  workspaces: z.array(WorkspaceDtoSchema),
  agents: z.array(AgentDtoSchema),
  projects: z.array(ProjectDtoSchema),
});

export type BoardSnapshot = z.infer<typeof BoardSnapshotSchema>;
export type WorkspaceDto = z.infer<typeof WorkspaceDtoSchema>;
export type AgentDto = z.infer<typeof AgentDtoSchema>;
export type ProjectDto = z.infer<typeof ProjectDtoSchema>;
export type GitState = z.infer<typeof GitStateSchema>;
export type GitCommit = z.infer<typeof GitCommitSchema>;

export const SaveBoardResultSchema = z.object({
  ok: z.boolean(),
  error: z.string().nullable(),
  snapshot: BoardSnapshotSchema,
});

export const GitHistorySchema = z.object({
  git: GitStateSchema,
  commits: z.array(GitCommitSchema),
});

export type SaveBoardResult = z.infer<typeof SaveBoardResultSchema>;
export type GitHistory = z.infer<typeof GitHistorySchema>;

export const boardSettingsDefinition = defineSettings({
  id: "storage",
  scope: "host",
  version: 1,
  schema: z.object({
    repoPath: z.string().default(DEFAULT_BOARD_REPO),
    autoCommit: z.boolean().default(true),
    refreshSeconds: z.number().int().min(10).max(300).default(30),
  }),
});

export type BoardSettings = z.infer<typeof boardSettingsDefinition.schema>;

const emptyInput = z.object({});

export const boardGetRpc = defineRpc({
  name: "systemboard.get",
  input: emptyInput,
  output: BoardSnapshotSchema,
});

export const boardSaveRpc = defineRpc({
  name: "systemboard.save",
  input: z.object({
    board: BoardSchema,
    expectedRevision: z.string(),
    message: z.string().optional(),
  }),
  output: SaveBoardResultSchema,
});

export const boardImportRpc = defineRpc({
  name: "systemboard.import",
  input: z.object({
    expectedRevision: z.string(),
    projectId: z.string().nullable().optional(),
  }),
  output: SaveBoardResultSchema,
});

export const boardHistoryRpc = defineRpc({
  name: "systemboard.history",
  input: z.object({
    limit: z.number().int().min(1).max(100).default(30),
  }),
  output: GitHistorySchema,
});

export const boardTurnsRpc = defineRpc({
  name: "systemboard.turns",
  input: z.object({
    agentIds: z.array(z.string()).min(1).max(50),
    limit: z.number().int().min(10).max(200).default(100),
  }),
  output: TurnsResultSchema,
});

export const boardRestoreRpc = defineRpc({
  name: "systemboard.restore",
  input: z.object({
    commit: z.string().min(4),
    expectedRevision: z.string(),
  }),
  output: SaveBoardResultSchema,
});
