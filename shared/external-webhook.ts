import { z } from "zod";
import type { LocalWebhookEvent, WebhookMode } from "./flow";

export const webhookSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("github"), repo: z.string().trim().max(150), pr: z.number().int().nonnegative().safe(),
    runId: z.number().int().nonnegative().safe().optional(), check: z.string().trim().max(250), actor: z.string().trim().max(48),
  }),
  z.object({ kind: z.literal("custom"), topic: z.string().trim().max(80) }),
]);
export type WebhookSource = z.infer<typeof webhookSourceSchema>;
export type GitHubSource = Extract<WebhookSource, { kind: "github" }>;
export type WebhookIntegration = { kind: "github"; repo: string } | { kind: "custom"; topic: string };
export const repoPattern = /^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/i;
export const topicPattern = /^[a-z0-9][a-z0-9_-]{0,79}$/i;

export function parseGitHubPullRequest(value: string) {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9]\d*)(?:\/(?:files|checks|commits))?\/?(?:[?#].*)?$/i.exec(value.trim());
  if (!match || !repoPattern.test(match[1]) || !Number.isSafeInteger(Number(match[2])))
    throw Error("请提交 GitHub PR 链接，例如 https://github.com/owner/repo/pull/123");
  return {repo:match[1],number:Number(match[2]),url:"https://github.com/"+match[1]+"/pull/"+match[2]};
}

export function validateWebhookSource(source: WebhookSource, mode: WebhookMode) {
  if (source.kind === "custom") {
    if (!topicPattern.test(source.topic)) throw Error("自定义来源名可用字母、数字、下划线和短横线，以字母或数字开头");
    return;
  }
  if (!repoPattern.test(source.repo)) throw Error("请填写 GitHub 仓库，例如 owner/repo");
  if (source.runId !== undefined) {
    if (!source.runId) throw Error("请填写 GitHub Actions 运行编号");
    if (source.pr || mode !== "check") throw Error("指定 Actions 运行时只接收该次运行的测试结果");
    return;
  }
  if (!source.pr) throw Error("请指定 GitHub PR 或 Actions 运行");
  if (mode !== "comment" && !source.check) throw Error("请填写 GitHub 检查的准确名称");
  if (source.actor && !/^[a-z\d][a-z\d-]{0,38}(?:\[bot\])?$/i.test(source.actor)) throw Error("请填写评论人的 GitHub 登录名");
}

export type ExternalCheck = {
  kind: "check"; name: string; sha: string; prs: number[]; result: "success" | "failure" | "pending";
  runId?: number; workflow?: boolean; checkId?: number;
};
export interface ExternalDelivery {
  source: WebhookIntegration;
  id: string;
  fingerprint: string;
  at: string;
  event: ExternalCheck | { kind: "comment"; pr: number; login: string; body: "/flow yes" | "/flow no" }
    | { kind: "custom"; value: LocalWebhookEvent };
}
