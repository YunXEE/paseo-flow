import { attentionLabels, type RunSummary } from "../shared/flow";
import type { NavigatorStatus } from "../shared/flow-navigator";
import type { RowState } from "./sidebar-status";
import { chinese, tr, trText } from "./i18n";

/** What holds a run: the one state that holds it, or how many nodes wait or are blocked. Empty when nothing holds it. */
export function runHold(run: RunSummary) {
  // Earlier hosts send a display label rather than a waitingFor key.
  if (run.urgent === "待确认交付") return tr(attentionLabels.delivery);
  if (run.urgent === "等你决定") return tr(attentionLabels.decision);
  if (run.urgent) return trText(run.urgent);
  const waiting = run.waiting ?? run.decisions, blocked = run.blocked ?? 0;
  return [waiting > 0 && tr("{waiting} 待处理",{waiting}), blocked > 0 && tr("{blocked} 阻断",{blocked})].filter(Boolean).join(" · ");
}

/** A running run in the words of its Flow library row. */
export function runProgress(run: RunSummary) {
  if (run.status === "ready") return tr("路径已走完，等你结束");
  if (run.status === "closing") return tr("正在结束");
  return runHold(run) || tr("运行中");
}

/**
 * A run's error. When a run ends, it lists every session and workspace that couldn't be archived, each with a cause
 * from Flow or from Paseo. A cause can hold any text, so the list is taken apart only where the next failure starts.
 */
export function runError(error: string | undefined) {
  const failures = /^结束运行时有会话或工作区没能归档，Flow 每分钟重试一次：([\s\S]+)$/.exec(error ?? "")?.[1];
  if (!failures || chinese()) return trText(error);
  return tr("结束运行时有会话或工作区没能归档，Flow 每分钟重试一次：{v}", {v:failures.replace(
    /(^|；)(会话|工作区) ([^：；]+)：([\s\S]*?)(?=；(?:会话|工作区) [^：；]+：|$)/g, (_, gap: string, kind: string, v: string, cause: string) => {
      const values = {v, v2:trText(cause)};
      return (gap && "; ") + (kind === "会话" ? tr("会话 {v}：{v2}@@end", values) : tr("工作区 {v}：{v2}@@end", values));
    })});
}

/** How 领航员 finds a run, with the sidebar status whose color it takes. */
export function navigatorFinding(status: NavigatorStatus): RowState {
  switch (status) {
    case "blocked": return { status: "failed", state: tr(attentionLabels.blocked) };
    case "attention": return { status: "needs_input", state: tr("需要注意") };
    case "normal": return { status: "idle", state: tr("正常@@run") };
  }
}

/** The second line of a run's sidebar group, after its progress bar: finished nodes out of all nodes, as in the Flow design. */
export function runGroupDetail(run: RunSummary) {
  return (run.progress?.done ?? run.completed) + "/" + run.total;
}
