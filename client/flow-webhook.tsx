import { Text } from "./flow-theme";
import { View } from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { openExternalUrl, useHosts } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { mergeFlowPullRequest, webhookIntegration, type Execution, type FlowNode, type WebhookMode } from "../shared/flow";
import type { WebhookSource } from "../shared/external-webhook";
import { Button, Label, Row, useFailure, type Colors } from "./flow-ui";
import { statusPalette } from "./status-colors";
import { useHostRpc } from "./owner-rpc";
import { tr, trText } from "./i18n";

type Target = { run: string; node: string; visit: number };
// `remote` names the host that runs the node when it isn't the host this copy of the run is on.
type WaitingProps = {
  c: Colors; host: string; remote?: string; target: Target; mode: WebhookMode; refresh: () => Promise<unknown>;
};

type Props = Omit<WaitingProps, "target" | "mode"> & {
  node: Extract<FlowNode, { kind: "webhook" }>; run: string; visit: number; waiting: boolean; tracking?:Execution["pullRequest"];
};

export function WebhookControls({ c, host, remote, run, node, visit, waiting, refresh, tracking }: Props) {
  const runsOn = remote ?? host;
  const owner = useHosts().find(item => item.serverId === runsOn);
  const target = { run, node: node.id, visit };
  const { source, event } = node;
  if (node.pullRequest) return <PullRequestControls c={c} remote={remote} target={target} tracking={tracking} autoMerge={node.pullRequest.autoMerge} waiting={waiting} refresh={refresh}/>;
  if (!source) return null;
  return <View style={{ gap: 8 }}>
    {source && <SourceDetails c={c} source={source} mode={event}/>}
    <Label c={c}>{source ? tr("所属主机") : tr("运行主机上的测试页")} · {owner?.label || runsOn}</Label>
    {waiting && (owner && owner.status !== "online"
      ? <Text style={{ color: c.statusWarning }}>{owner.status === "connecting" ? tr("正在连接运行主机…") : tr("运行主机未连接，恢复连接后可继续。")}</Text>
      : <ExternalWebhookActions c={c} host={runsOn} remote={remote} target={target} mode={event} refresh={refresh} source={source}/>)}
  </View>;
}

function PullRequestControls({c,remote,target,tracking,autoMerge,waiting,refresh}:{
  c:Colors;remote?:string;target:Target;tracking?:Execution["pullRequest"];autoMerge:boolean;waiting:boolean;refresh:()=>Promise<unknown>;
}) {
  const rpc=useHostRpc(mergeFlowPullRequest,remote);
  const failure=useFailure();
  const merge=useMutation({mutationFn:()=>rpc(target),onError:failure,onSettled:()=>refresh(),retry:false});
  if (!tracking) return waiting?<Label c={c} muted>{tr("等待上游交付 PR 链接")}</Label>:null;
  return <View style={{gap:8}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <Text numberOfLines={1} style={{flex:1,minWidth:0,color:c.foregroundMuted,fontSize:12}}>{tracking.url.split("github.com/")[1]??tracking.url}</Text>
      <Button c={c} size="sm" tone="outline" icon="ExternalLink" title={tr("打开 GitHub PR")} onPress={()=>void openExternalUrl(tracking.url).catch(failure)}/>
      {waiting&&!autoMerge&&tracking.mergeable&&<Button c={c} size="sm" tone="primary" icon="GitMerge" title={tr("合并 PR")} disabled={merge.isPending} onPress={()=>merge.mutate()}/>}
    </View>
    {tracking.cleanup&&<Label c={c} muted>{tracking.cleanup==="pending"?tr("等待清理本地 Worktree"):trText(tracking.cleanup)}</Label>}
  </View>;
}

function SourceDetails({ c, source, mode }: { c: Colors; source: WebhookSource; mode: WebhookMode }) {
  const failure = useFailure();
  if (source.kind === "custom") return <Label c={c}>{tr("自定义 · {topic}",{topic:source.topic})}</Label>;
  const githubUrl = "https://github.com/" + source.repo + (source.runId ? "/actions/runs/" + source.runId : "/pull/" + source.pr);
  return <>
    <Text accessibilityRole="link" style={{ color: statusPalette(c).running, fontSize: 14, textDecorationLine: "underline" }}
      onPress={() => void openExternalUrl(githubUrl).catch(failure)}>
      GitHub · {source.repo} · {source.runId ? "Actions #" + source.runId : "PR #" + source.pr}
    </Text>
    {!source.runId && mode !== "comment" && <Label c={c} muted>{tr("检查名称 · {check}",{check:source.check})}</Label>}
    {!source.runId && mode !== "check" && <Label c={c} muted>{tr("评论人 · {v}（/flow yes 或 /flow no）",{v:source.actor || source.repo.split("/")[0]})}</Label>}
  </>;
}

function ExternalWebhookActions({ c, host, remote, target, source, mode, refresh }: WaitingProps & { source: WebhookSource }) {
  const rpc = useHostRpc(webhookIntegration, remote);
  const address = useQuery({
    queryKey: ["flow-webhook-address", host, target.run, target.node, target.visit],
    queryFn: async () => (await rpc({ ...target, action: "details" })).url,
    gcTime: 0, retry: false,
  });
  const failure = useFailure();
  const copyAddress = useMutation({ mutationFn: (url: string) => copyText(url), onError: failure });
  const copySecret = useMutation({
    mutationFn: async () => {
      const { secret } = await rpc({ ...target, action: "secret" });
      if (!secret) throw Error(tr("运行主机未返回签名密钥。"));
      await copyText(secret);
    },
    onError: failure, retry: false,
  });
  const check = useMutation({
    mutationFn: async () => (await rpc({ ...target, action: "check" })).detail,
    onError: failure, onSettled: () => refresh(), retry: false,
  });
  const url = address.isError ? undefined : address.data;
  const canCheck = source.kind === "github" && mode !== "comment";
  return <>
    {address.isPending && <Label c={c} muted>{tr("正在获取接收地址…")}</Label>}
    {url && <>
      <Label c={c} muted>{tr("接收地址")}</Label>
      <Text selectable style={{ color: c.foreground, fontSize: 14 }}>{url}</Text>
      {url.startsWith("http://127.0.0.1:") && <Label c={c} muted>
        {source.kind === "github" ? tr("在 GitHub 填写公网 HTTPS 地址，将同一路径转发到这里。") : tr("其他设备投递时，将 HTTPS 入口的同一路径转发到这里。")}
      </Label>}
    </>}
    {address.error && <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text selectable style={{ flex: 1, minWidth: 0, color: c.statusDanger, fontSize: 12, lineHeight: 17 }}>{trText(address.error.message)}</Text>
      <Button c={c} size="sm" tone="outline" icon="RotateCw" title={tr("重新获取接收地址")} disabled={address.isFetching} onPress={() => void address.refetch()}/>
    </View>}
    {(!!url || canCheck) && <Row>
      {url && <><Button c={c} size="sm" tone="outline" icon="Copy" title={copyAddress.isSuccess ? tr("地址已复制") : tr("复制接收地址")} onPress={() => copyAddress.mutate(url)}/>
        <Button c={c} size="sm" tone="outline" icon="KeyRound" disabled={copySecret.isPending} title={copySecret.isSuccess ? tr("签名密钥已复制") : tr("复制签名密钥")}
          onPress={() => copySecret.mutate()}/></>}
      {canCheck && <Button c={c} size="sm" tone="outline" icon="ListChecks" title={tr("核对当前检查")} disabled={check.isPending} onPress={() => check.mutate()}/>}
    </Row>}
    {check.isPending && <Label c={c} muted>{tr("正在从 GitHub 读取结果…")}</Label>}
    {check.data && <Label c={c} muted>{check.data}</Label>}
  </>;
}
