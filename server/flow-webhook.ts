import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { webhookModeNames, type LocalWebhookEvent, type WebhookMode, type WebhookReply } from "../shared/flow";

export class WebhookError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function evaluateWebhook(mode: WebhookMode, event: LocalWebhookEvent, source = "Webhook"): WebhookReply {
  if (mode !== "either" && mode !== event.type) return { result:"ignored", detail:"此节点只接收"+webhookModeNames[mode] };
  if (event.type === "check") {
    if (event.result === "pending") return { result:"ignored", detail:"测试仍在运行，继续等待" };
    return event.result === "success" ? { result:"yes", detail:source+" · 测试通过" } : { result:"no", detail:source+" · 测试失败" };
  }
  if (event.body === "/flow yes") return { result:"yes", detail:source+" · 评论 /flow yes" };
  if (event.body === "/flow no") return { result:"no", detail:source+" · 评论 /flow no" };
  return { result:"ignored", detail:"评论未匹配 /flow yes 或 /flow no，继续等待" };
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {"content-type":"application/json; charset=utf-8"});
  response.end(JSON.stringify(body));
}

export class ExternalWebhookServer {
  private server?: Server;
  private listening?: Promise<string>;
  private disposed = false;
  constructor(
    private readonly preferredPort: number,
    private readonly external: (request: IncomingMessage, response: ServerResponse) => Promise<boolean>,
  ) {}
  static portFor(directory: string) {
    return 43000 + createHash("sha256").update(directory).digest().readUInt16BE(0) % 10000;
  }
  start(): Promise<string> {
    if (this.disposed) return Promise.reject(Error("Webhook 已关闭"));
    return this.listening ??= this.listen(this.preferredPort).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE" && this.preferredPort && !this.disposed) return this.listen(0);
      throw error;
    }).catch(error => { this.listening=undefined; throw error; });
  }
  private listen(port: number): Promise<string> {
    const server = createServer({requestTimeout:10000, headersTimeout:10000}, (req,res) => {
      res.setHeader("connection","close");
      res.setHeader("cache-control","no-store");
      res.setHeader("referrer-policy","no-referrer");
      res.setHeader("x-content-type-options","nosniff");
      void this.handle(req,res).catch(error => {
        if (res.destroyed || res.headersSent) return;
        json(res,error instanceof WebhookError ? error.status : 500,{error:error instanceof WebhookError ? error.message : "Webhook 处理失败"});
      });
    });
    this.server = server;
    return new Promise((resolve,reject) => {
      server.once("error",reject);
      server.listen(port,"127.0.0.1",()=>{
        const address = server.address();
        if (this.disposed || !address || typeof address === "string") {
          server.close(); reject(Error("Webhook 已关闭")); return;
        }
        server.unref();
        resolve("http://127.0.0.1:"+address.port);
      });
    });
  }
  dispose() {
    this.disposed=true;
    this.server?.close();
    this.server?.closeAllConnections();
  }
  private async handle(request: IncomingMessage, response: ServerResponse) {
    if (!await this.external(request,response)) throw new WebhookError(404,"????? Webhook");
  }
}
