import type { AutoReviewReport, Execution, Run, WorkNode } from "../shared/flow";
import type { FlowOptions } from "../shared/flow-settings";
import { append } from "./flow-engine";
import { inputPrompt } from "./flow-inputs";

/**
 * 节点复核 is for agents that work long without the user. Its clock counts the time the node's session spends in turns.
 * It restarts when the user steps in, by typing in the session, answering its question or writing to it in the chat, and
 * when the session answers a review or hands over to the user. Messages between nodes and other Flow calls don't restart
 * it. It pauses between turns and while a tool permission or native question waits. A session that worked alone this long
 * is asked to restate what it is doing, once per stretch.
 */
type Clocked = Pick<Execution, "reviewClock" | "questions" | "permissions" | "session">;

/** The session started a turn. The clock goes on from where the last turn left it. */
export function turnStarted(state: Execution, now: string) {
  if (state.session?.status !== "running") state.session = {status:"running", since:now};
  if (state.reviewClock) pauseOrResume(state, now);
  else state.reviewClock = {from:now, ...(waiting(state) && {paused:now})};
}
/** The session ended its turn. Idle time doesn't count as work. */
export function turnEnded(state: Execution, now: string, failed: boolean) {
  state.session = {status:failed ? "error" : "idle", since:now};
  pauseOrResume(state, now);
}
/** The user stepped in, or the session answered a review or handed over to the user. A paused clock stays paused from now. */
export function restartReview(state: Clocked, now: string) {
  if (state.reviewClock) state.reviewClock = {from:now, ...(state.reviewClock.paused && {paused:now})};
}
function waiting(state: Clocked) {
  return !!(state.questions?.length || state.permissions?.length);
}
/** The user typed in the session at `at`. */
export function typedAt(state: Clocked, at: string) {
  if (state.reviewClock && Date.parse(at) > Date.parse(state.reviewClock.from)) state.reviewClock = {...state.reviewClock, from:at};
}
/** Paseo's app gives what a person types in it this kind of message ID. What Flow and other agents send has another. */
export function typedByUser(item: {type: string; messageId?: string; clientMessageId?: string}) {
  return item.type === "user_message" && !!(item.clientMessageId ?? item.messageId)?.startsWith("msg_");
}
/** Only time in a turn counts, without the time a permission or native question waits for the user. */
export function pauseOrResume(state: Clocked, now: string) {
  const clock = state.reviewClock;
  if (!clock) return;
  if (waiting(state) || (state.session && state.session.status !== "running")) { clock.paused ??= now; return; }
  if (!clock.paused) return;
  const shifted = Date.parse(clock.from) + Math.max(0, Date.parse(now) - Date.parse(clock.paused));
  state.reviewClock = {from:new Date(shifted).toISOString()};
}

export function reviewDue(run: Run, node: WorkNode, state: Execution | undefined, options: FlowOptions, here: boolean, now = Date.now()) {
  const clock = state?.reviewClock;
  return !!(state && clock && !clock.paused && options.reviewEnabled && run.status === "active" && here &&
    state.phase === "running" && !state.archived && state.launch === "none" && state.session?.status === "running" &&
    !waiting(state) && (now - Date.parse(clock.from)) / 60_000 >= options.reviewMinutes);
}

/** What Flow sends the session. It names itself as automatic so the agent neither restarts nor takes it as the user's. */
export function reviewPrompt(run: Run, node: WorkNode, state: Execution, review: number, minutes: number) {
  const task = inputPrompt(node.prompt).trim();
  return [
    "Flow 系统自动复核 · Flow「" + run.graph.name + "」 / " + node.name + " / 第 " + state.visit + " 次进入 · 第 " + review + " 次复核",
    "你已独自工作 " + minutes + " 分钟，期间用户没有介入。这是 Flow 按项目设置自动发出的复核，不是新任务，也不是用户的意见。不要重新开始，也不要撤销已经完成的工作。",
    "",
    "请在当前这一步告一段落后，对照下面的任务原文、交付要求 v" + (state.requirementsVersion ?? 1) + " 和用户决策，检查自己的理解是否偏离，然后调用 flow_review(visit=" +
      state.visit + ", review=" + review + ") 汇报：",
    "- goal：用一两句话复述你现在理解的本节点目标。",
    "- done：到目前为止完成了什么。",
    "- next：接下来做什么，离交付还差什么。",
    "- drift：与任务原文、交付要求或用户决策不一致的地方，以及你拿不准的地方。没有就不填。",
    "",
    "需要时用 flow_read_node 查最新任务和交付要求，用 flow_read_decisions 查用户决策。",
    "汇报只用于记录。它不会结束本节点，也不会等待用户答复。汇报后按核对过的理解继续工作。如果发现已经偏离，先纠正方向再继续。遇到必须由用户决定的问题，用原生提问；无法原生提问时用 flow_wait。",
    ...(task ? ["", "本节点任务原文（仅供对照，不是新任务）：", task] : []),
  ].join("\n");
}

/** Records a sent review in the chat and starts the next stretch. Returns its number. */
export function recordReviewRequest(run: Run, node: WorkNode, minutes: number, now: string) {
  const state = run.states[node.id];
  const review = (state.reviews ?? 0) + 1;
  state.reviews = review;
  state.reviewClock = {from:now};
  append(run, "system", "Flow", "系统自动复核 · 第 " + review + " 次 · Agent 已独自工作 " + minutes + " 分钟", node.id);
  run.messages[run.messages.length - 1].autoReview = {visit:state.visit, review, minutes};
  return review;
}

export function reviewReportText(review: number, report: AutoReviewReport) {
  return ["系统自动复核汇报 · 第 " + review + " 次", "理解的目标：" + report.goal, "已完成：" + report.done, "下一步：" + report.next,
    ...(report.drift ? ["偏离与疑问：" + report.drift] : [])].join("\n");
}
/** The session's report on a review Flow sent it this visit. A repeated report is already recorded. */
export function recordReviewReport(run: Run, node: WorkNode, agent: string, review: number, report: AutoReviewReport, now: string) {
  const state = run.states[node.id];
  if (!state.reviews || review > state.reviews) throw Error("本轮没有第 " + review + " 次自动复核");
  const done = run.messages.some(m => m.node === node.id && m.visit === state.visit && m.autoReview?.review === review && m.autoReview.report);
  if (done) return false;
  const clean = {...report, ...(report.drift?.trim() ? {drift:report.drift.trim()} : {drift:undefined})};
  if (!clean.drift) delete clean.drift;
  append(run, "agent", node.name, reviewReportText(review, clean), node.id);
  const entry = run.messages[run.messages.length - 1];
  entry.sourceAgentId = agent;
  entry.autoReview = {visit:state.visit, review, report:clean};
  restartReview(state, now);
  return true;
}
