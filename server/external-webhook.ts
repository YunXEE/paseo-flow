import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { repoPattern, topicPattern, type ExternalCheck, type ExternalDelivery, type WebhookIntegration } from "../shared/external-webhook";
const deliveryId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const maxBody = 1024 * 1024;
const date = z.iso.datetime({offset:true}).transform(value => new Date(value).toISOString());
const prNumber = z.number().int().positive();
const checkFields = z.object({
  name: z.string().min(1), status: z.literal("completed"), conclusion: z.string(),
  head_sha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i),
  pull_requests: z.array(z.object({number:prNumber})).optional().default([]),
});
const checkRun = checkFields.extend({id:prNumber, completed_at:date});
const workflowRun = checkFields.extend({id:prNumber, updated_at:date});
const issueComment = z.object({
  issue: z.object({ number:prNumber, pull_request:z.object({}).nullish() }),
  comment: z.object({ body:z.string(), user:z.object({login:z.string().min(1)}), created_at:date, author_association:z.string() }),
});
const githubEnvelope = z.object({
  repository:z.object({full_name:z.string()}), action:z.string().optional(),
  check_run:z.unknown().optional(), workflow_run:z.unknown().optional(),
});
const customBody = z.discriminatedUnion("type", [
  z.object({at:date, type:z.literal("check"), result:z.enum(["success","failure","pending"])}),
  z.object({at:date, type:z.literal("comment"), body:z.enum(["/flow yes","/flow no"])}),
]);

type Normalized = Pick<ExternalDelivery, "event" | "at">;
class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function routeSource(path: string): WebhookIntegration | undefined {
  const repoPrefix = "/hooks/github/", customPrefix = "/hooks/custom/";
  if (path.startsWith(repoPrefix)) {
    const repo = path.slice(repoPrefix.length).toLowerCase();
    if (repoPattern.test(repo)) return {kind:"github", repo};
  } else if (path.startsWith(customPrefix)) {
    const topic = path.slice(customPrefix.length);
    if (topicPattern.test(topic)) return {kind:"custom", topic};
  }
}

export function webhookPath(source: WebhookIntegration): string {
  if (source.kind === "github" && repoPattern.test(source.repo)) return "/hooks/github/" + source.repo.toLowerCase();
  if (source.kind === "custom" && topicPattern.test(source.topic)) return "/hooks/custom/" + source.topic;
  throw Error("Webhook 的仓库或主题无效");
}

function checkResult(conclusion: string): ExternalCheck["result"] | undefined {
  if (conclusion === "success") return "success";
  if (["failure", "timed_out", "startup_failure"].includes(conclusion)) return "failure";
}

export function normalizeGitHubEvent(repo: string, eventName: string, value: unknown): Normalized | undefined {
  const envelope = githubEnvelope.parse(value);
  if (envelope.repository.full_name.toLowerCase() !== repo.toLowerCase()) {
    throw new RequestError(403, "仓库不匹配");
  }
  if (eventName === "issue_comment" && envelope.action === "created") {
    const {issue, comment} = issueComment.parse(value);
    if (!issue.pull_request || !["OWNER","MEMBER","COLLABORATOR"].includes(comment.author_association)) return;
    const body = comment.body.trim();
    if (body !== "/flow yes" && body !== "/flow no") return;
    return {at:comment.created_at, event:{kind:"comment", pr:issue.number, login:comment.user.login, body}};
  }
  if (envelope.action !== "completed" || (eventName !== "check_run" && eventName !== "workflow_run")) return;
  const run = eventName === "workflow_run" ? workflowRun.parse(envelope.workflow_run) : checkRun.parse(envelope.check_run);
  const result = checkResult(run.conclusion);
  if (!result) return;
  const event: ExternalCheck = {kind:"check", name:run.name, sha:run.head_sha.toLowerCase(), prs:run.pull_requests.map(p => p.number), result};
  if ("completed_at" in run) return {at:run.completed_at, event:{...event, checkId:run.id}};
  return {at:run.updated_at, event:{...event, workflow:true, runId:run.id}};
}

function normalizeCustomEvent(value: unknown): Normalized {
  const {at, ...event} = customBody.parse(value);
  return {at, event:{kind:"custom", value:event}};
}

async function bodyBytes(request: IncomingMessage) {
  if (Number(request.headers["content-length"]) > maxBody) throw new RequestError(413, "请求体过大");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({destroyOnReturn:false})) {
    size += chunk.length;
    if (size > maxBody) throw new RequestError(413, "请求体过大");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function header(request: IncomingMessage, name: string) {
  const value = request.headers[name];
  return typeof value === "string" ? value : "";
}

function writeReply(response: ServerResponse, status: number, message: string) {
  response.writeHead(status, {"content-type":"application/json; charset=utf-8", "cache-control":"no-store"});
  response.end(JSON.stringify({message}));
}

export class ExternalWebhookReceiver {
  constructor(private readonly directory: string, private readonly receive: (event: ExternalDelivery) => Promise<void>) {}

  private keyFile(source: WebhookIntegration) {
    const hash = createHash("sha256").update(webhookPath(source)).digest("hex");
    return join(this.directory, hash + ".key");
  }

  private async readKey(file: string) {
    try {
      const key = await readFile(file, "utf8");
      if (!/^[0-9a-f]{64}$/.test(key)) throw Error("Webhook 签名密钥文件无效");
      return key;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  async secret(source: WebhookIntegration): Promise<string> {
    const file = this.keyFile(source);
    const existing = await this.readKey(file);
    if (existing) return existing;
    await mkdir(this.directory, {recursive:true, mode:0o700});
    const key = randomBytes(32).toString("hex");
    const temporary = file + "." + randomUUID() + ".tmp";
    await writeFile(temporary, key, {mode:0o600, flag:"wx"});
    try {
      // Link publishes the complete key once, even if a second plugin instance is setting it up.
      await link(temporary, file);
      return key;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const winner = await this.readKey(file);
      if (!winner) throw Error("Webhook 签名密钥不可用");
      return winner;
    } finally {
      await unlink(temporary);
    }
  }

  async handle(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
    const path = request.url ?? "";
    if (!path.startsWith("/hooks/")) return false;
    try {
      const source = routeSource(path);
      if (!source) throw new RequestError(404, "找不到这个 Webhook");
      if (request.method !== "POST") {
        response.setHeader("allow", "POST");
        throw new RequestError(405, "请使用 POST");
      }
      const authority = "127.0.0.1:" + request.socket.localPort;
      if (request.headers.host !== authority || (request.headers.origin && request.headers.origin !== "http://" + authority)) {
        throw new RequestError(403, "请向接收主机转发");
      }
      if (header(request, "content-type").split(";")[0].trim().toLowerCase() !== "application/json") {
        throw new RequestError(415, "请发送 application/json");
      }
      const github = source.kind === "github";
      const key = await this.readKey(this.keyFile(source));
      if (!key) throw new RequestError(404, "找不到这个 Webhook");
      const signature = /^sha256=([a-f0-9]{64})$/i.exec(header(request, github ? "x-hub-signature-256" : "x-coco-signature-256"));
      if (!signature) throw new RequestError(401, "签名无效");
      const bytes = await bodyBytes(request);
      const digest = createHmac("sha256", key).update(bytes).digest();
      if (!timingSafeEqual(digest, Buffer.from(signature[1], "hex"))) throw new RequestError(401, "签名无效");
      const id = header(request, github ? "x-github-delivery" : "x-coco-delivery");
      if (!deliveryId.test(id)) throw new RequestError(400, "投递 ID 无效");
      const eventName = header(request, "x-github-event");
      if (github && !eventName) throw new RequestError(400, "缺少事件名称");
      let value: unknown;
      try { value = JSON.parse(bytes.toString("utf8")); }
      catch { throw new RequestError(400, "请求体应为 JSON"); }
      const normalized = source.kind === "github" ? normalizeGitHubEvent(source.repo, eventName, value) : normalizeCustomEvent(value);
      if (normalized) {
        const fingerprint = createHash("sha256").update(bytes).digest("hex");
        try { await this.receive({...normalized, source, id:id.toLowerCase(), fingerprint}); }
        catch { throw new RequestError(503, "暂时无法处理投递"); }
      }
      // All signed deliveries get a generic receipt. No Flow state or private PR text is returned to the sender.
      writeReply(response, 200, normalized ? "accepted" : "ignored");
    } catch (error) {
      if (!response.destroyed && !response.headersSent) {
        if (error instanceof RequestError) writeReply(response, error.status, error.message);
        else if (error instanceof z.ZodError) writeReply(response, 422, "事件格式无效");
        else writeReply(response, 503, "暂时无法处理投递");
      }
    }
    return true;
  }
}
