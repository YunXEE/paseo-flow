import assert from "node:assert/strict";
import test from "node:test";
import { isWaitingForJoin, outputTargets, runSchema, type Drawing, type FlowNode, type OutputPort, type RunGraphEdit, type WorkNode } from "../shared/flow";
import { alreadyAppliedRunIncrement, applyRunIncrement, finish, flowIndex, makeRun } from "./flow-engine";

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
