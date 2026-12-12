import { useState } from "react";
import { View } from "react-native";
import { repoPattern, type GitHubSource } from "../shared/external-webhook";
import { pullRequestInput, pullRequestInputs, webhookModeNames, type FlowNode, type WebhookMode } from "../shared/flow";
import { Button, Field, Label, Row, Segmented, ToggleRow, webhookSourceNames, type Colors } from "./flow-ui";
import { tr } from "./i18n";

type WebhookNode = Extract<FlowNode, { kind: "webhook" }>;
type Update = (fields: Partial<Pick<WebhookNode, "event" | "source" | "pullRequest">>) => void;
type SourceKind = keyof typeof webhookSourceNames | "pr";

function githubTargetFromLink(text: string) {
  let url: URL;
  try { url = new URL(text); } catch { return; }
  if (url.protocol !== "https:" || url.hostname !== "github.com") return;
  const match = /^\/([^/]+\/[^/]+)\/(pull|actions\/runs)\/(\d+)(?:\/|$)/.exec(url.pathname);
  if (!match || !repoPattern.test(match[1])) return;
  const id = Number(match[3]);
  if (id > 0 && Number.isSafeInteger(id)) return { repo: match[1], actions: match[2] === "actions/runs", id };
}

function GitHubTargetFields({ c, source, edit }: { c: Colors; source: GitHubSource; edit: Update }) {
  const [partial, setPartial] = useState("");
  const actions = source.runId !== undefined;
  const current = (actions ? source.runId : source.pr) ?? 0;
  function setTarget(repo: string, run: boolean, id: number) {
    if (run) edit({ event: "check", source: { ...source, repo, pr: 0, runId: id, check: "", actor: "" } });
    else edit({ source: { ...source, repo, pr: id, runId: undefined } });
  }
  function input(text: string) {
    const raw = text.trim();
    const link = githubTargetFromLink(raw);
    if (link) {
      setPartial("");
      setTarget(link.repo, link.actions, link.id);
      return;
    }
    const id = /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : 0;
    setPartial(id ? "" : text);
    if (id !== current) setTarget(source.repo, actions, id);
  }
  function select(run: boolean) {
    if (run === actions) return;
    setPartial("");
    setTarget(source.repo, run, 0);
  }
  return <>
    <Label c={c}>{tr("GitHub 目标")}</Label>
    <Segmented<"pr" | "run"> c={c} grow value={actions ? "run" : "pr"} onChange={key => select(key === "run")}
      items={[{ key: "pr", title: "Pull Request" }, { key: "run", title: tr("Actions 运行") }]}/>
    <Field c={c} title={tr("仓库")} value={source.repo} hint="owner/repo" maxLength={150}
      onChange={repo => edit({ source: { ...source, repo } })}/>
    <Field c={c} title={actions ? tr("Actions 运行编号或链接") : tr("PR 编号或链接")} value={current ? String(current) : partial}
      hint={actions ? "https://github.com/owner/repo/actions/runs/123" : "https://github.com/owner/repo/pull/123"} onChange={input}/>
    {actions && <Label c={c} muted>{tr("等待这次 Actions 运行的最终结果。")}</Label>}
  </>;
}

function EventFields({ c, event, edit }: { c: Colors; event: WebhookMode; edit: Update }) {
  return <>
    <Label c={c}>{tr("接收事件")}</Label>
    <Segmented<WebhookMode> c={c} size="sm" grow value={event} onChange={mode => edit({ event: mode })}
      items={(["either", "check", "comment"] as const).map(mode => ({ key: mode, title: webhookModeNames[mode] }))}/>
  </>;
}

export function WebhookFields({ c, node, nodes, edit }: { c: Colors; node: WebhookNode; nodes:FlowNode[]; edit: Update }) {
  const { source, event, pullRequest } = node;
  const kind = pullRequest ? "pr" : source?.kind;
  const actions = source?.kind === "github" && source.runId !== undefined;
  const input=pullRequestInput(nodes,node);
  const options=pullRequestInputs(nodes,node.id);
  function select(next: SourceKind) {
    if (next === kind) return;
    if (next === "github") edit({ pullRequest:undefined,source: { kind: next, repo: "", pr: 0, check: "", actor: "" } });
    else if (next === "custom") edit({ pullRequest:undefined,source: { kind: next, topic: "" } });
    else edit({ source: undefined,pullRequest:{autoMerge:false} });
  }
  return <View style={{ gap: 8 }}>
    <Label c={c}>{tr("事件来源")}</Label>
    <Segmented<SourceKind> c={c} grow value={kind ?? null} onChange={select}
      items={(["pr", "github", "custom"] as const).map(k => ({ key: k, title: k === "pr" ? "GitHub PR" : tr(webhookSourceNames[k]) }))}/>
    {pullRequest&&<>
      <Label c={c}>{tr("上游 GitHub PR 链接")}</Label>
      {options.length?<Row>{options.map(option=><Button key={option.node+"/"+option.item} c={c} size="sm" tone="outline" title={option.label}
        active={input?.node===option.node&&input.item===option.item}
        onPress={()=>edit({pullRequest:{autoMerge:pullRequest.autoMerge,node:option.node,item:option.item}})}/>)}</Row>
        :<Label c={c} muted>{tr("在相连的 Agent 节点添加「GitHub PR 链接」交付项。")}</Label>}
      <ToggleRow c={c} title={tr("自动合并")} detail={tr("GitHub 允许时自动发起普通合并。关闭时在节点记录中点「合并 PR」。")} value={pullRequest.autoMerge}
        onChange={autoMerge=>edit({pullRequest:{...pullRequest,autoMerge}})}/>
    </>}
    {source?.kind === "github" && <GitHubTargetFields c={c} source={source} edit={edit}/>}
    {source?.kind === "custom" && <Field c={c} title={tr("来源名（topic）")} value={source.topic} hint="build-results" maxLength={80}
      onChange={topic => edit({ source: { ...source, topic } })}/>}
    {source && !actions && <EventFields c={c} event={event} edit={edit}/>}
    {source?.kind === "github" && !actions && <>
      {event !== "comment" && <Field c={c} title={tr("检查名称（精确匹配）")} value={source.check}
        hint={tr("GitHub Checks 中的完整名称")} maxLength={250} onChange={check => edit({ source: { ...source, check } })}/>}
      {event !== "check" && <Field c={c} title={tr("评论人登录名（可选）")} value={source.actor}
        hint={tr("默认使用仓库所有者{v}",{v:(source.repo.includes("/") ? " " + source.repo.split("/")[0] : "")})} maxLength={48}
        onChange={actor => edit({ source: { ...source, actor } })}/>}
    </>}
  </View>;
}
