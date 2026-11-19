import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { hostname } from "node:os";
import { localWebhookEventSchema, webhookModeNames, webhookReplySchema, type LocalWebhookEvent, type WebhookMode, type WebhookReply } from "../shared/flow";

export interface WebhookTarget { run: string; node: string; visit: number; key: string }
export interface WebhookPage { title: string; mode: WebhookMode; outcome?: WebhookReply }
export class WebhookError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function evaluateWebhook(mode: WebhookMode, event: LocalWebhookEvent, source = "本地 Webhook"): WebhookReply {
  if (mode !== "either" && mode !== event.type) return { result:"ignored", detail:"此节点只接收"+webhookModeNames[mode] };
  if (event.type === "check") {
    if (event.result === "pending") return { result:"ignored", detail:"测试仍在运行，继续等待" };
    return event.result === "success" ? { result:"yes", detail:source+" · 测试通过" } : { result:"no", detail:source+" · 测试失败" };
  }
  if (event.body === "/flow yes") return { result:"yes", detail:source+" · 评论 /flow yes" };
  if (event.body === "/flow no") return { result:"no", detail:source+" · 评论 /flow no" };
  return { result:"ignored", detail:"评论未匹配 /flow yes 或 /flow no，继续等待" };
}

const maxBody = 4096;
async function readEvent(request: IncomingMessage): Promise<LocalWebhookEvent> {
  const contentType = request.headers["content-type"]?.split(";")[0].toLowerCase().trim();
  if (contentType !== "application/json") throw new WebhookError(415, "请发送 application/json");
  if (Number(request.headers["content-length"]) > maxBody) throw new WebhookError(413, "请求体过大");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBody) throw new WebhookError(413, "请求体过大");
    chunks.push(chunk);
  }
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new WebhookError(400, "请求体应为 JSON"); }
  const parsed = localWebhookEventSchema.safeParse(value);
  if (!parsed.success) throw new WebhookError(422, "测试事件需要 result，评论事件需要 body");
  return parsed.data;
}

function escapeHtml(value: string) {
  return value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
}

function pageHtml(page: WebhookPage) {
  const checks = page.mode !== "comment" ? '<fieldset><legend>模拟测试结果</legend><button data-result="success">测试通过</button> <button data-result="failure">测试失败</button> <button data-result="pending">测试进行中</button></fieldset>' : "";
  const comment = page.mode !== "check" ? '<form><label>模拟评论 <input name="body" maxlength="500" required value="/flow yes"></label> <button>发送评论</button><p>输入 /flow yes 走「是」，输入 /flow no 走「否」。</p></form>' : "";
  const outcome=page.outcome;
  const status=outcome ? outcome.detail+" → "+(outcome.result==="yes"?"是":"否")+
    (outcome.nextNode ? "。Flow 已交接到「"+outcome.nextNode+"」。" : "。本分支已走到末端。") : "等待事件";
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>本地 Webhook 测试</title><style>:root{color-scheme:light dark;font:16px system-ui}body{max-width:38rem;margin:4rem auto;padding:0 1rem}h1{font-size:1.4rem}fieldset,form{margin:1.5rem 0;padding:1rem}button,input{font:inherit;padding:.35rem .6rem}output{display:block;margin:1rem 0}</style>
<h1>本地 Webhook 测试</h1><p>${escapeHtml(page.title)} · ${escapeHtml(hostname())}</p>
${outcome ? "" : checks + comment}<output aria-live="polite">${escapeHtml(status)}</output>
<p id="handoff" ${outcome ? "" : "hidden"}>回到 Paseo 的运行图，点亮起的节点查看记录或继续。</p>
<script>
const status=document.querySelector("output");
async function send(event){
  const buttons=document.querySelectorAll("button"); buttons.forEach(b=>b.disabled=true);
  let done=false;
  try{const response=await fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(event)});
    const data=await response.json(); done=data.result==="yes"||data.result==="no";
    if(done){
      status.textContent=data.detail+" → "+(data.result==="yes"?"是":"否")+(data.nextNode?"。Flow 已交接到「"+data.nextNode+"」。":"。本分支已走到末端。");
      document.querySelector("#handoff").hidden=false;
    }else status.textContent=data.detail||data.error;
  }catch{status.textContent="未能连接运行主机，请重新打开节点记录中的网址。"}
  buttons.forEach(b=>b.disabled=done);
}
document.querySelectorAll("[data-result]").forEach(b=>b.onclick=()=>send({type:"check",result:b.dataset.result}));
const form=document.querySelector("form"); if(form)form.onsubmit=e=>{e.preventDefault();send({type:"comment",body:form.elements.body.value})};
</script></html>`;
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {"content-type":"application/json; charset=utf-8"});
  response.end(JSON.stringify(body));
}

export class LocalWebhookServer {
  private server?: Server;
  private listening?: Promise<string>;
  private disposed = false;
  constructor(
    private readonly inspect: (target: WebhookTarget) => WebhookPage,
    private readonly receive: (target: WebhookTarget, event: LocalWebhookEvent) => Promise<WebhookReply>,
    private readonly preferredPort: number,
    private readonly external?: (request: IncomingMessage, response: ServerResponse) => Promise<boolean>,
  ) {}
  static portFor(directory: string) {
    return 43000 + createHash("sha256").update(directory).digest().readUInt16BE(0) % 10000;
  }
  start(): Promise<string> {
    if (this.disposed) return Promise.reject(Error("本地 Webhook 已关闭"));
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
        json(res,error instanceof WebhookError ? error.status : 500,{error:error instanceof WebhookError ? error.message : "本地 Webhook 处理失败"});
      });
    });
    this.server = server;
    return new Promise((resolve,reject) => {
      server.once("error",reject);
      server.listen(port,"127.0.0.1",()=>{
        const address = server.address();
        if (this.disposed || !address || typeof address === "string") {
          server.close(); reject(Error("本地 Webhook 已关闭")); return;
        }
        server.unref();
        resolve("http://127.0.0.1:"+address.port);
      });
    });
  }
  async url(target: WebhookTarget) {
    const origin=await this.start();
    return origin+"/webhook/"+[target.run,target.node,target.visit,target.key].join("/");
  }
  async simulate(target: WebhookTarget, event: LocalWebhookEvent): Promise<WebhookReply> {
    const response=await fetch(await this.url(target),{method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify(event),redirect:"error",signal:AbortSignal.timeout(10000)});
    const reply=await response.json();
    if (!response.ok) throw Error(reply.error || "本地投递失败");
    return webhookReplySchema.parse(reply);
  }
  dispose() {
    this.disposed=true;
    this.server?.close();
    this.server?.closeAllConnections();
  }
  private async handle(request: IncomingMessage, response: ServerResponse) {
    if (this.external && await this.external(request, response)) return;
    const authority="127.0.0.1:"+request.socket.localPort;
    if (request.headers.host!==authority || (request.headers.origin && request.headers.origin!=="http://"+authority))
      throw new WebhookError(403,"请从运行主机打开此网址");
    const route=/^\/webhook\/([A-Za-z0-9_-]{1,120})\/([A-Za-z0-9_-]{1,120})\/([1-9]\d{0,9})\/([a-f0-9-]{36})$/.exec(request.url || "");
    if (!route) throw new WebhookError(404,"找不到这个 Webhook");
    const target={run:route[1],node:route[2],visit:Number(route[3]),key:route[4]};
    const page=this.inspect(target);
    if (request.method==="GET" || request.method==="HEAD") {
      response.writeHead(200,{"content-type":"text/html; charset=utf-8","content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"});
      response.end(request.method==="GET" ? pageHtml(page) : undefined);
      return;
    }
    if (request.method!=="POST") { response.setHeader("allow","GET, HEAD, POST"); throw new WebhookError(405,"请使用 POST 发送事件"); }
    const result=await this.receive(target,await readEvent(request));
    json(response,result.result==="ignored"?202:200,result);
  }
}
