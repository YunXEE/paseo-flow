import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { isWaitingForJoin, joinWaitReason, outputTargets, readNodeGuidance, runNodeSettings, runSchema, type Drawing, type FlowNode, type OutputPort, type RunGraphEdit, type WorkNode } from "../shared/flow";
import { deliveredOutputs, forwardPredecessors } from "../shared/flow-topology";
import { alreadyAppliedRunIncrement, applyRunIncrement, attachSuccessor, finish, flowIndex, makeRun, recoverJoinWaits } from "./flow-engine";

function work(id: string, ...next: string[]): WorkNode {
  return {id, name:id, x:0, y:0, kind:"agent", workspaceId:"ws", profileId:"test", prompt:id, skill:"", join:"all", next};
}
function human(id: string, yes: string | null = null, no: string | null = null): Extract<FlowNode, {kind:"human"}> {
  return {id, name:id, x:0, y:0, kind:"human", yes, no};
}
function drawing(...nodes: FlowNode[]): Drawing {
  return {id:"template", name:"修复", project:"project", revision:3, entry:nodes[0].id, nodes};
}
function edit(request: string, changes: Partial<Omit<RunGraphEdit, "request">> = {}): RunGraphEdit {
  return {request, nodes:[], links:[], moves:[], ...changes};
}
function link(source: string, port: OutputPort, target: string) {
  return {source, port, target};
}

test("未启动节点可编辑，连线与模板保留，拒绝过期、已开始或已归档的修改", () => {
  const task = work("draft","gate"), template = drawing(human("gate","draft"),task);
  const run = makeRun(template,"ws","repo","pending");
  const before = runNodeSettings(task);
  const update = edit("edit", {updates:[{node:task.id,before,after:{...before,name:"new name"}}]});
  applyRunIncrement(run,update);
  assert.equal(run.graph.nodes[1].name,"new name");
  assert.deepEqual(outputTargets(run.graph.nodes[1],"next"),["gate"]);
  assert.equal(template.nodes[1].name,"draft");
  assert.equal(run.states.draft.visit,0);
  const snapshot=structuredClone(run);
  assert.throws(()=>applyRunIncrement(run,{...update,request:"stale"}),/别处更新/);
  assert.deepEqual(run,snapshot);
  finish(run,"gate",1,"继续",true);
  applyRunIncrement(run,update); // A lost response can still be acknowledged after dispatch.
  assert.throws(()=>applyRunIncrement(run,{...update,request:"started"}),/已经开始/);
  run.status="closed";
  assert.throws(()=>applyRunIncrement(run,{...update,request:"closed"}),/已结束/);
});

test("尚未开始的汇合从等待改为分别启动会交接已到达的输入",()=>{
  const target=work("target");
  const run=makeRun(drawing(work("start","left","right"),work("left","target"),work("right","target"),target),"ws","repo","waiting");
  finish(run,"start",1,"开始");
  finish(run,"left",1,"已交付");
  assert.equal(run.states.target.visit,0);
  const before=runNodeSettings(target);
  applyRunIncrement(run,edit("any",{updates:[{node:target.id,before,after:{...before,join:"any"}}]}));
  assert.equal(run.states.target.visit,1);
  assert.equal(run.states.target.from,"left");
  finish(run,"right",1,"已交付");
  assert.equal(run.states.target.queued,1);
});

test("增量和快捷追加保存约束与鼓励，等价的重试幂等，旧版申请签名仍可重试", () => {
  const run = makeRun(drawing(work("start")), "ws", "repo", "guidance");
  const original = structuredClone(run.graph);
  const extra: WorkNode = {...work("extra"), skill:"/trace",
    constraints:[{kind:"skill",value:" /trace "},{kind:"text",value:"保留采样点"}],
    encouragements:[{kind:"skill",value:"preview"},{kind:"skill",value:"preview"}]};
  const change = edit("add", {nodes:[extra], links:[link("start","next","extra")]});
  applyRunIncrement(run, change);
  const saved = run.graph.nodes[1] as WorkNode;
  assert.deepEqual(readNodeGuidance(saved), {
    constraints:[{kind:"skill",value:"/trace"},{kind:"text",value:"保留采样点"}],
    encouragements:[{kind:"skill",value:"preview"}],
  });
  assert.equal(saved.skill, "");
  assert.deepEqual(run.graph.nodes[0], {...original.nodes[0],next:["extra"]});
  assert.equal(alreadyAppliedRunIncrement(run, {...change,nodes:[saved]}), true);
  assert.throws(() => applyRunIncrement(run, {...change,nodes:[{...saved,encouragements:[]}]}), /同一次申请/);
  attachSuccessor(run,{source:"extra",port:"next"},{...work("tail"),skill:"/legacy"});
  assert.deepEqual((run.graph.nodes[2] as WorkNode).constraints, [{kind:"skill",value:"/legacy"}]);

  const oldNode: WorkNode = {id:"old",name:"old",x:0,y:0,kind:"agent",workspaceId:"ws",profileId:"test",prompt:"old",skill:"/legacy",join:"all",next:[]};
  const old = edit("old-request",{nodes:[oldNode]});
  const signature = createHash("sha256").update(JSON.stringify(old)).digest("hex");
  run.graphEdits!.push({request:old.request,signature,nodes:[oldNode.id],links:[]});
  const reopened = runSchema.parse(run);
  assert.equal(alreadyAppliedRunIncrement(reopened, old), true);
  assert.throws(() => alreadyAppliedRunIncrement(reopened, {...old,nodes:[{...oldNode,skill:"other"}]}), /同一次申请/);
});

test("待结束的运行一次新增独立并行任务，三路交付汇合到同一个节点", () => {
  const template = drawing(work("original", "delivered"), work("delivered"));
  const run = makeRun(template, "ws", "repo", "run");
  finish(run, "original", 1, "发现问题");
  finish(run, "delivered", 1, "确定方案");
  run.states.delivered.receipts.push({itemId:"spec", visit:1, value:"docs/spec.md"});
  const originalStates = structuredClone(run.states);
  const change = edit("parallel", {
    nodes:[work("accept"), work("input"), work("animation")],
    links:[link("input", "next", "accept"), link("delivered", "next", "accept"), link("animation", "next", "accept")],
  });
  assert.equal(run.status, "ready");
  applyRunIncrement(run, change);
  assert.equal(run.status, "active");
  assert.deepEqual(template.nodes.map(n => n.id), ["original", "delivered"]);
  assert.equal(run.graph.entry, template.entry);
  assert.equal(run.graph.revision, template.revision);
  assert.deepEqual(run.states.original, originalStates.original);
  assert.deepEqual(run.states.delivered, originalStates.delivered);
  assert.equal(run.states.input.phase, "running");
  assert.equal(run.states.animation.phase, "running");
  assert.equal(run.states.accept.visit, 0);
  assert.deepEqual(run.states.accept.arrivals, {delivered:1});
  finish(run, "animation", 1, "已交付动画");
  assert.equal(run.states.accept.visit, 0);
  finish(run, "input", 1, "已交付输入");
  assert.equal(run.states.accept.phase, "running");
  assert.equal(run.states.accept.visit, 1);
  assert.equal(run.states.accept.queued, 0);
  finish(run, "accept", 1, "通过");
  assert.equal(run.status, "ready");

  const reopened = runSchema.parse(JSON.parse(JSON.stringify(run)));
  const beforeRetry = structuredClone(reopened);
  assert.equal(alreadyAppliedRunIncrement(reopened, change), true);
  applyRunIncrement(reopened, change);
  assert.deepEqual(reopened, beforeRetry);
  assert.throws(() => applyRunIncrement(reopened, {...change, links:[]}), /同一次申请/);
  assert.deepEqual(reopened, beforeRetry);
});

test("已走过的判断出口只向新增连线补交一次，保留同一出口原有的所有连线", () => {
  for (const oldRun of [false, true]) {
    const run = makeRun(drawing(human("choice", "previous", "retry"), work("previous"), work("retry")), "ws", "repo", "branch");
    finish(run, "choice", 1, "批准", true);
    finish(run, "previous", 1, "已完成");
    if (oldRun) {
      delete run.states.choice.lastExit;
      for (const message of run.messages) delete message.visit;
    }
    const oldDecision = structuredClone(run.states.choice);
    const oldResult = structuredClone(run.states.previous);
    applyRunIncrement(run, edit("fanout", {
      nodes:[work("also-yes"), work("also-no")],
      links:[link("choice", "yes", "also-yes"), link("choice", "no", "also-no"), link("choice", "yes", "also-yes")],
    }));
    const branch = run.graph.nodes[0];
    assert.deepEqual(outputTargets(branch, "yes"), ["previous", "also-yes"]);
    assert.deepEqual(outputTargets(branch, "no"), ["retry", "also-no"]);
    assert.deepEqual(run.states.choice, oldDecision);
    assert.deepEqual(run.states.previous, oldResult);
    assert.equal(run.states["also-yes"].visit, 1);
    assert.equal(run.states["also-yes"].queued, 0);
    assert.equal(run.states["also-no"].visit, 0);
    assert.equal(run.states.retry.visit, 0);
    finish(run, "also-yes", 1, "并行交付");
    assert.equal(run.status, "ready");
    const messages = structuredClone(run.messages);
    applyRunIncrement(run, edit("duplicate-edge", {links:[link("choice", "yes", "also-yes")]}));
    assert.deepEqual(run.messages, messages);
    assert.equal(run.states["also-yes"].visit, 1);
  }
});

test("运行中可从已占用的判断出口另接现有节点，未来的决定同时派发给全部目标", () => {
  const run = makeRun(drawing(human("review", "current"), work("current")), "ws", "repo", "future");
  const change = edit("while-waiting", {
    nodes:[work("new"), human("extra")],
    links:[link("review", "yes", "new"), link("review", "yes", "extra"), link("extra", "no", "review")],
  });
  applyRunIncrement(run, change);
  for (const id of ["current", "new", "extra"]) assert.equal(run.states[id].visit, 0);
  finish(run, "review", 1, "通过", true);
  assert.equal(run.states.current.phase, "running");
  assert.equal(run.states.new.phase, "running");
  assert.equal(run.states.extra.phase, "blocked");
  finish(run, "current", 1, "原任务完成");
  finish(run, "new", 1, "新任务完成");
  finish(run, "extra", 1, "选择回路", false);
  assert.equal(run.states.review.visit, 2);
  assert.equal(run.states.review.phase, "blocked");
  finish(run, "review", 2, "这次结束", false);
  assert.equal(run.status, "ready");
});

test("历史交付接到已执行节点时保留其中的当前会话与已完成交付", () => {
  const run = makeRun(drawing(work("a", "b"), work("b", "c"), work("c")), "ws", "repo", "preserve");
  finish(run, "a", 1, "A");
  finish(run, "b", 1, "B");
  const original = structuredClone(run.states);
  applyRunIncrement(run, edit("cross-link", {links:[link("a", "next", "c"), link("b", "next", "a")]}));
  assert.deepEqual(run.states, original);
  assert.deepEqual(outputTargets(run.graph.nodes[0], "next"), ["b", "c"]);
  finish(run, "c", 1, "C");
  assert.equal(run.status, "ready");
});

test("旧存档中因缺少前驱而阻塞的汇合收到剩余交付后能启动", () => {
  const template = drawing(work("start", "left", "gate"), work("left", "merge"), human("gate", "merge"), work("merge"));
  const run = makeRun(template, "ws", "repo", "waiting");
  finish(run, "start", 1, "分工");
  finish(run, "left", 1, "已交");
  finish(run, "gate", 1, "暂不执行", false);
  assert.equal(run.states.merge.phase, "blocked");
  assert.equal(run.states.merge.joinWaiting, true);
  delete run.states.merge.joinWaiting;
  assert.equal(isWaitingForJoin(run.states.merge), true);
  assert.throws(() => finish(run, "merge", 0, "提前结束"), /等待前驱/);
  applyRunIncrement(run, edit("try-again", {nodes:[work("trigger")], links:[link("trigger", "next", "gate")]}));
  finish(run, "trigger", 1, "再次判断");
  assert.equal(run.states.gate.visit, 2);
  finish(run, "gate", 2, "继续", true);
  assert.equal(run.states.merge.phase, "running");
  assert.equal(run.states.merge.visit, 1);
  assert.equal(run.states.merge.queued, 0);
  assert.equal(isWaitingForJoin(run.states.merge), false);
  finish(run, "merge", 1, "已汇合");
  assert.equal(run.status, "ready");
});

test("方案交付后增量加验收与返工判断，否直接驱动第二轮，旧存档可恢复一次", () => {
  const run = makeRun(drawing(work("plan")), "ws", "repo", "rework");
  finish(run, "plan", 1, "方案");
  applyRunIncrement(run, edit("add-work", {nodes:[work("verify")], links:[link("plan", "next", "verify")]}));
  applyRunIncrement(run, edit("add-gate", {
    nodes:[{...human("gate"), join:"all"}], links:[link("verify", "next", "gate"), link("gate", "no", "verify")],
  }));
  const original = structuredClone(run.states.plan);
  finish(run, "verify", 1, "首轮产物");
  run.states.verify.receipts.push({itemId:"demo", visit:1, value:"demo.html"});
  const savedBeforeDecision = structuredClone(run.states.verify);
  finish(run, "gate", 1, "需要修改", false, "采用正式模型");
  assert.equal(run.states.verify.visit, 2);
  assert.equal(run.states.verify.phase, "running");
  assert.equal(run.states.verify.from, "gate");
  assert.equal(run.states.verify.queued, 0);
  assert.deepEqual(run.states.plan, original);
  assert.equal(deliveredOutputs(run).get("verify"), "next");
  assert.equal(deliveredOutputs(run).get("gate"), "no");

  const old = runSchema.parse(JSON.parse(JSON.stringify(run)));
  old.states.verify = {...savedBeforeDecision, phase:"blocked", reason:joinWaitReason, arrivals:{gate:1}};
  delete old.states.verify.joinWaiting;
  delete old.states.verify.handoff;
  delete old.states.verify.arriving;
  const savedAsDone = structuredClone(old);
  savedAsDone.states.verify.phase = "done";
  savedAsDone.states.verify.reason = "";
  recoverJoinWaits(savedAsDone);
  assert.equal(savedAsDone.states.verify.visit, 2);
  recoverJoinWaits(old);
  assert.equal(old.states.verify.visit, 2);
  assert.equal(old.states.verify.agentId, savedBeforeDecision.agentId);
  assert.equal(old.states.verify.arrivals.plan, 0);
  assert.deepEqual(old.states.verify.receipts, savedBeforeDecision.receipts);
  const recovered = structuredClone(old);
  recoverJoinWaits(old);
  assert.deepEqual(old, recovered);
  finish(old, "verify", 2, "正式模型");
  finish(old, "gate", 2, "通过", true);
  assert.equal(old.status, "ready");
  assert.equal(deliveredOutputs(old).get("gate"), "yes");
});

test("并行汇合首次等两路，单路返工继续沿用另一份交付", () => {
  const graph = drawing(work("start", "b", "a"), work("b", "gate"), work("a", "gate"), {...human("gate", null, "a"), join:"all"});
  const run = makeRun(graph, "ws", "repo", "parallel-review");
  assert.deepEqual(forwardPredecessors(run).get("gate"), new Set(["a", "b"]));
  assert.deepEqual(forwardPredecessors(run).get("a"), new Set(["start"]));
  finish(run, "start", 1, "分工");
  finish(run, "a", 1, "A1");
  assert.equal(run.states.gate.visit, 0);
  finish(run, "b", 1, "B1");
  finish(run, "gate", 1, "返工", false, "修正 A 的素材");
  assert.equal(run.states.a.phase, "running");
  assert.equal(run.states.b.phase, "done");
  finish(run, "a", 2, "A2");
  assert.equal(run.states.gate.visit, 2);
  assert.equal(run.states.b.visit, 1);
  finish(run, "gate", 2, "通过", true);
  assert.equal(run.status, "ready");
  assert.deepEqual(run.states.gate.handoff?.agents, {start:1, a:2, b:1});
});

test("返工前新接入的独立任务仍要交付，等待期间保留已完工的上一轮", () => {
  const run = makeRun(drawing(work("plan","verify"), work("verify","gate"), human("gate", null,"verify")), "ws", "repo", "new-prerequisite");
  finish(run, "plan", 1, "方案");
  finish(run, "verify", 1, "结果");
  applyRunIncrement(run, edit("extra-input", {nodes:[work("input")], links:[link("input","next","verify")]}));
  finish(run, "gate", 1, "再验", false, "请一起核对新结果");
  assert.equal(run.states.verify.phase, "done");
  assert.equal(run.states.verify.visit, 1);
  recoverJoinWaits(run);
  assert.equal(run.states.verify.visit, 1);
  finish(run, "input", 1, "新结果");
  assert.equal(run.states.verify.visit, 2);
  assert.equal(run.states.verify.from, "gate");
  assert.deepEqual(run.states.verify.handoff?.agents, {plan:1, verify:1, input:1});
  finish(run, "verify", 2, "核对完毕");
  finish(run, "gate", 2, "通过", true);
  assert.equal(run.status, "ready");
});

test("汇合也可落在判断上，齐备后才显示为待判断或产生指标和 Webhook 工作", () => {
  const decisions: FlowNode[] = [
    {...human("judge"), join:"all"},
    {...human("judge"), kind:"metric", join:"all", rule:{mode:"atMost", threshold:10, unit:"ms", file:"metrics.json"}},
    {...human("judge"), kind:"webhook", join:"all", event:"check"},
  ];
  for (const judge of decisions) {
    const run = makeRun(drawing(work("start", "left", "right"), work("left", "judge"), human("right", "judge"), judge), "ws", "repo", "decision-join");
    finish(run, "start", 1, "分工");
    finish(run, "left", 1, "左侧");
    finish(run, "right", 1, "等下次", false);
    assert.equal(isWaitingForJoin(run.states.judge), true);
    assert.equal(run.states.judge.webhook, undefined);
    assert.throws(() => finish(run, "judge", 0, "抢先判断", true), /等待前驱/);
    assert.equal(flowIndex({version:1, drawings:[], runs:[run]}).runs[0].decisions, 0);
    applyRunIncrement(run, edit("retry-decision", {nodes:[work("update")], links:[link("update", "next", "right")]}));
    finish(run, "update", 1, "补材料");
    finish(run, "right", 2, "采用", true);
    assert.equal(run.states.judge.visit, 1);
    assert.equal(isWaitingForJoin(run.states.judge), false);
    assert.equal(run.states.judge.phase, judge.kind === "metric" ? "running" : "blocked");
    assert.equal(Boolean(run.states.judge.webhook), judge.kind === "webhook");
    assert.equal(flowIndex({version:1, drawings:[], runs:[run]}).runs[0].decisions, judge.kind === "human" ? 1 : 0);
    finish(run, "judge", 1, "完成", true);
    assert.equal(run.status, "ready");
  }
});

test("位置修改有冲突时整个修改作废，同一位置的重投与其他位置的修改可合并", () => {
  const run = makeRun(drawing(work("a", "b"), work("b")), "ws", "repo", "layout");
  const moveA = {node:"a", fromX:0, fromY:0, x:10, y:20};
  applyRunIncrement(run, edit("first", {moves:[moveA]}));
  const before = structuredClone(run);
  assert.throws(() => applyRunIncrement(run, edit("stale", {nodes:[work("lost")], moves:[{...moveA, x:18}]})), /位置已/);
  assert.deepEqual(run, before);
  applyRunIncrement(run, edit("second", {moves:[moveA, {...moveA, node:"b", x:-56}]}));
  assert.deepEqual(run.graph.nodes.map(({id, x, y}) => [id, x, y]), [["a", 10, 20], ["b", -56, 20]]);
  assert.deepEqual(run.states, before.states);
  assert.match(run.messages.at(-1)!.text, /调整 1 个节点的位置/);
  const messages = run.messages.length;
  applyRunIncrement(run, edit("same-position", {moves:[moveA]}));
  assert.equal(run.messages.length, messages);
});

test("独立画出的人工回路保留为待启动，之后再接入已交付出口即可运行", () => {
  const run = makeRun(drawing(work("original")), "ws", "repo", "disconnected-cycle");
  finish(run, "original", 1, "确定方案");
  applyRunIncrement(run, edit("draw-cycle", {
    nodes:[work("revise"), human("approve")],
    links:[link("approve", "no", "revise"), link("revise", "next", "approve")],
  }));
  assert.equal(run.status, "ready");
  assert.equal(run.states.revise.phase, "pending");
  assert.equal(run.states.approve.phase, "pending");

  const reopened = runSchema.parse(JSON.parse(JSON.stringify(run)));
  applyRunIncrement(reopened, edit("connect-cycle", {links:[link("original", "next", "approve")]}));
  assert.equal(reopened.status, "active");
  assert.equal(reopened.states.approve.phase, "blocked");
  assert.equal(reopened.states.approve.visit, 1);
  finish(reopened, "approve", 1, "需要修改", false);
  assert.equal(reopened.states.revise.phase, "running");
  finish(reopened, "revise", 1, "修改完成");
  assert.equal(reopened.states.approve.visit, 2);
  finish(reopened, "approve", 2, "通过", true);
  assert.equal(reopened.status, "ready");
});

test("拒绝替换旧节点、悬空、自动判断回路以及归档后的修改", () => {
  const legacy = {...work("old"), profileId:undefined, provider:"codex"};
  const run = makeRun(drawing(legacy), "ws", "repo", "validation");
  const loop = {...human("m"), kind:"metric" as const, rule:{mode:"atMost" as const, unit:"ms" as const, threshold:10, file:"metrics.json"}};
  const bad: [Partial<Omit<RunGraphEdit, "request">>, RegExp][] = [
    [{nodes:[work("old")]}, /同 ID/],
    [{nodes:[work("new", "old")]}, /本批连线/],
    [{nodes:[{...work("new"), prompt:" "}]}, /任务说明/],
    [{links:[link("old", "yes", "old")]}, /没有所选出口/],
    [{nodes:[work("new")], links:[link("new", "next", "missing")]}, /不存在/],
    [{nodes:[loop], links:[link("old", "next", "m"), link("m", "yes", "m")]}, /自动判断回路/],
  ];
  const before = structuredClone(run);
  for (const [change, error] of bad) {
    assert.throws(() => applyRunIncrement(run, edit("rejected", change)), error);
    assert.deepEqual(run, before);
  }
  applyRunIncrement(run, edit("legacy-profile", {nodes:[work("independent")]}));
  assert.equal(run.states.independent.visit, 1);
  assert.deepEqual(run.states.old, before.states.old);
  for (const status of ["closing", "closed"] as const) {
    run.status = status;
    const archived = structuredClone(run);
    assert.throws(() => applyRunIncrement(run, edit("late", {nodes:[work("too-late")]})), /已结束/);
    assert.deepEqual(run, archived);
  }
});
