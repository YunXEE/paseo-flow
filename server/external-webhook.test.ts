import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { ExternalCheck, ExternalDelivery, GitHubSource, WebhookIntegration } from "../shared/external-webhook";
import { ExternalWebhookReceiver, webhookPath } from "./external-webhook";
import { decideExternal, type HookNode } from "./flow-external-decision";
import { readGitHubCheck } from "./flow-github";

const github: WebhookIntegration = {kind:"github", repo:"Owner/Example"};
const custom: WebhookIntegration = {kind:"custom", topic:"Build"};
const at = "2026-01-02T03:04:05Z", iso = new Date(at).toISOString();
const sha = "ab".repeat(20);
const repository = {full_name:"Owner/Example"};

async function fixture(t: TestContext, receive: (event: ExternalDelivery) => Promise<void> = async () => {}) {
  const dir = await mkdtemp(join(tmpdir(), "coco-external-hook-"));
  const receiver = new ExternalWebhookReceiver(dir, receive);
  const server = createServer((req, res) => {
    void receiver.handle(req, res).then(handled => { if (!handled) { res.writeHead(404); res.end(); } });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
    await rm(dir, {recursive:true, force:true});
  });
  return {dir, receiver, origin};
}

function headers(source: WebhookIntegration, key: string, bytes: string, id: string = randomUUID(), name = "ping") {
  const signature = "sha256=" + createHmac("sha256", key).update(bytes).digest("hex");
  const transport: Record<string,string> = source.kind === "github" ?
    {"x-github-delivery":id, "x-github-event":name, "x-hub-signature-256":signature} :
    {"x-coco-delivery":id, "x-coco-signature-256":signature};
  return {"content-type":"application/json", ...transport};
}

function rawPost(url: string, headers: Record<string,string>, chunks: string[]) {
  return new Promise<number|undefined>((resolve, reject) => {
    const req = request(url, {method:"POST", headers}, res => { res.resume(); resolve(res.statusCode); });
    req.on("error", reject);
    for (const chunk of chunks) req.write(chunk);
    req.end();
  });
}

test("Webhook 密钥按源私有保存，并发设置和重启均读取同一完整密钥", async t => {
  const {dir, receiver, origin} = await fixture(t);
  assert.equal((await fetch(origin + "/hooks/unknown")).status, 404);
  const url = origin + webhookPath(github);
  const bytes = JSON.stringify({repository});
  assert.equal((await fetch(url, {method:"POST", body:bytes, headers:headers(github, "unprovisioned", bytes)})).status, 404);
  assert.deepEqual(await readdir(dir), []);
  const fresh = new ExternalWebhookReceiver(dir, async () => {});
  const keys = await Promise.all(Array.from({length:12}, (_, i) => (i % 2 ? receiver : fresh).secret(github)));
  assert.equal(new Set(keys).size, 1);
  assert.match(keys[0], /^[0-9a-f]{64}$/);
  assert.equal(await fresh.secret({kind:"github", repo:"owner/EXAMPLE"}), keys[0]);
  assert.notEqual(await receiver.secret(custom), keys[0]);
  const files = await readdir(dir);
  assert.equal(files.length, 2);
  if (process.platform !== "win32") assert.equal((await stat(join(dir, files[0]))).mode & 0o777, 0o600);
  assert.throws(() => webhookPath({kind:"github", repo:"Owner/.."}));
  assert.throws(() => webhookPath({kind:"custom", topic:"../hooks"}));
});

test("GitHub 原始字节签名、投递 ID、回环和仓库约束，签名 ping 不驱动节点", async t => {
  const received: ExternalDelivery[] = [];
  const {origin, receiver} = await fixture(t, async event => { received.push(event); });
  const url = origin + webhookPath(github), key = await receiver.secret(github);
  const bytes = JSON.stringify({repository, zen:"界"}, null, 2);
  const post = (body: string, h: Record<string,string>) => fetch(url, {method:"POST", body, headers:h});
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await post(bytes, headers(github, key, bytes))).status, 200);
  assert.equal((await post(bytes.trimEnd() + "\n", headers(github, key, bytes))).status, 401);
  assert.equal((await post(bytes, headers(github, key, bytes, "not-an-id"))).status, 400);
  assert.equal(await rawPost(url, {...headers(github, key, bytes), host:"external.example"}, [bytes]), 403);
  assert.equal((await post(bytes, {...headers(github, key, bytes), origin:"https://other.example"})).status, 403);
  assert.equal((await post(bytes, {...headers(github, key, bytes), "content-type":"text/plain"})).status, 415);
  const wrongRepo = JSON.stringify({repository:{full_name:"other/example"}});
  assert.equal((await post(wrongRepo, headers(github, key, wrongRepo))).status, 403);
  assert.equal((await post("{", headers(github, key, "{"))).status, 400);
  const tooLarge = "x".repeat(1024 * 1024 + 1);
  assert.equal((await post(tooLarge, headers(github, key, tooLarge))).status, 413);
  // No Content-Length: enforce the same bound for chunked clients before parsing.
  const chunkedStatus = await rawPost(url, headers(github, key, tooLarge), [tooLarge.slice(0,900_000), tooLarge.slice(900_000)]);
  assert.equal(chunkedStatus, 413);
  assert.deepEqual(received, []);
});

test("GitHub 只交付已完成的检查、Actions 运行和可信 PR 评论的完整指令", async t => {
  const received: ExternalDelivery[] = [];
  const {origin, receiver} = await fixture(t, async event => { received.push(event); });
  const url = origin + webhookPath(github), key = await receiver.secret(github);
  const send = async (name: string, fields: object) => {
    const id = randomUUID(), bytes = JSON.stringify({repository, ...fields});
    const response = await fetch(url, {method:"POST", body:bytes, headers:headers(github, key, bytes, id, name)});
    assert.equal(response.status, 200);
    return {id, fingerprint:createHash("sha256").update(bytes).digest("hex")};
  };
  const check = {id:23, name:"单元测试", head_sha:sha, status:"completed", conclusion:"success", pull_requests:[{number:94}], completed_at:at};
  await send("check_run", {action:"created", check_run:check});
  for (const conclusion of ["cancelled", "skipped", "neutral", "action_required"]) {
    await send("check_run", {action:"completed", check_run:{...check, conclusion}});
  }
  const first = await send("check_run", {action:"completed", check_run:check});
  const workflow = {id:999, name:"发布包", head_sha:sha, status:"completed", conclusion:"timed_out", pull_requests:[], updated_at:at};
  await send("workflow_run", {action:"completed", workflow_run:workflow});
  const issue = {number:94, pull_request:{url:"unused"}};
  const comment = {body:"/flow yes", user:{login:"Owner"}, created_at:at, author_association:"OWNER"};
  await send("issue_comment", {action:"edited", issue, comment});
  await send("issue_comment", {action:"created", issue:{number:94}, comment});
  await send("issue_comment", {action:"created", issue, comment:{...comment, author_association:"NONE"}});
  await send("issue_comment", {action:"created", issue, comment:{...comment, body:"同意 /flow yes"}});
  await send("issue_comment", {action:"created", issue, comment});
  assert.equal(received.length, 3);
  assert.deepEqual(received[0], {
    ...first, at:iso, source:{kind:"github", repo:"owner/example"},
    event:{kind:"check", checkId:23, name:"单元测试", sha, prs:[94], result:"success"},
  });
  assert.deepEqual(received[1].event, {kind:"check", runId:999, workflow:true, name:"发布包", sha, prs:[], result:"failure"});
  assert.deepEqual(received[2].event, {kind:"comment", pr:94, login:"Owner", body:"/flow yes"});
});

test("其他来源使用独立主题和签名，Flow 写入失败时允许用原事件重试", async t => {
  const writes: ExternalDelivery[] = [];
  const {origin, receiver} = await fixture(t, async event => {
    writes.push(event);
    if (writes.length === 1) throw Error("private runtime information");
  });
  const url = origin + webhookPath(custom), key = await receiver.secret(custom);
  const otherKey = await receiver.secret({kind:"custom", topic:"Other"});
  const id = randomUUID(), bytes = JSON.stringify({type:"check", result:"failure", at});
  const send = (value: string, secret = key, deliveryId = id) =>
    fetch(url, {method:"POST", body:value, headers:headers(custom, secret, value, deliveryId)});
  assert.equal((await send(bytes, otherKey)).status, 401);
  assert.equal((await send(JSON.stringify({type:"check", result:"failure"}))).status, 422);
  const unavailable = await send(bytes);
  assert.equal(unavailable.status, 503);
  assert.doesNotMatch(await unavailable.text(), /private|failure/);
  assert.equal((await send(bytes)).status, 200);
  assert.deepEqual(writes[0], writes[1]);
  assert.equal((await send(bytes, key, randomUUID())).status, 200);
  assert.equal(writes[1].fingerprint, writes[2].fingerprint);
  assert.deepEqual(writes[0].event, {kind:"custom", value:{type:"check", result:"failure"}});
});

const prSource: GitHubSource = {kind:"github", repo:"Owner/Example", pr:94, check:"编译 / test", actor:"Maintainer"};
const hookNode: HookNode = {kind:"webhook", event:"either", source:prSource, id:"hook", name:"PR", x:0, y:0, yes:null, no:null};
const delivery = (event: ExternalDelivery["event"]): ExternalDelivery => ({
  source:github, id:randomUUID(), at:iso, fingerprint:"a".repeat(64), event,
});

test("PR 判断回读准确检查的最新 ID 与当前 head，同名歧义和读取中换 head 都继续等待", async () => {
  const record = {id:36, name:prSource.check, sha, status:"completed", conclusion:"success", at:iso};
  const otherSha = "cd".repeat(20);
  function reader(records: typeof record[], heads = [sha, sha]) {
    return () => readGitHubCheck(prSource, async endpoint => {
      if (endpoint === "repos/Owner/Example/pulls/94") return heads.shift();
      assert.equal(endpoint, "repos/Owner/Example/commits/" + sha + "/check-runs?filter=latest&per_page=100&check_name=" + encodeURIComponent(prSource.check));
      return {total:records.length, checks:records};
    });
  }
  const event: ExternalCheck = {kind:"check", name:prSource.check, prs:[94], sha, result:"success", checkId:36};
  const match = (e: ExternalCheck, read = reader([record])) => decideExternal(hookNode, delivery(e), read);
  assert.equal((await match(event))?.result, "yes");
  assert.equal(await match({...event, checkId:35}), undefined);
  assert.equal(await match({...event, sha:otherSha}), undefined);
  const ambiguous = [record, {...record, id:37}];
  assert.equal((await reader(ambiguous)()).result, "pending");
  assert.equal(await match(event, reader(ambiguous)), undefined);
  assert.equal(await match(event, reader([record], [sha,otherSha])), undefined);
});

test("Actions 运行编号与 PR 评论作者分别限定适用节点，其他运行、作者或 PR 均不交接", async () => {
  const source: GitHubSource = {...prSource, pr:0, runId:456, check:""};
  const current = await readGitHubCheck(source, async endpoint => {
    assert.equal(endpoint, "repos/Owner/Example/actions/runs/456");
    return {id:456, name:"发布", sha, status:"in_progress", conclusion:null, at:iso};
  });
  assert.equal(current.result, "pending");
  await assert.rejects(readGitHubCheck(source, async () =>
    ({id:455, name:"发布", sha, status:"completed", conclusion:"success", at:iso})), /编号不匹配/);
  const noRead = async () => assert.fail("this event is fully scoped by the signed sender and configured target");
  const actionNode: HookNode = {...hookNode, source, event:"check"};
  const action: ExternalCheck = {kind:"check", name:"发布", sha, prs:[], workflow:true, runId:456, result:"failure"};
  const apply = (node: HookNode, event: ExternalDelivery["event"]) => decideExternal(node, delivery(event), noRead);
  assert.equal((await apply(actionNode, action))?.result, "no");
  assert.equal(await apply(actionNode, {...action, runId:477}), undefined);
  assert.equal(await apply(actionNode, {...action, workflow:undefined}), undefined);
  const comment = {kind:"comment" as const, pr:94, login:"maintainer", body:"/flow yes" as const};
  assert.equal((await apply(hookNode, comment))?.result, "yes");
  assert.equal(await apply(hookNode, {...comment, login:"Owner"}), undefined);
  assert.equal(await apply(hookNode, {...comment, pr:95}), undefined);
  assert.equal(await apply(actionNode, comment), undefined);
});
