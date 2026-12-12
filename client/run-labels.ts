import type { RunSummary } from "../shared/flow";

/** What holds a run: the one state that holds it, or how many nodes wait or are blocked. Empty when nothing holds it. */
export function runHold(run: RunSummary) {
  if (run.urgent) return run.urgent;
  const waiting = run.waiting ?? run.decisions, blocked = run.blocked ?? 0;
  return [waiting > 0 && waiting + " 待处理", blocked > 0 && blocked + " 阻断"].filter(Boolean).join(" · ");
}

/** A running run in the words of its Flow library row. */
export function runProgress(run: RunSummary) {
  if (run.status === "ready") return "路径已走完，等你结束";
  if (run.status === "closing") return "正在结束";
  return runHold(run) || "运行中";
}

/** The second line of a run's sidebar group, after its progress bar: finished nodes out of all nodes, as in the Flow design. */
export function runGroupDetail(run: RunSummary) {
  return (run.progress?.done ?? run.completed) + "/" + run.total;
}
