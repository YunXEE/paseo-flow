import { useState } from "react";
import { Text, View } from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { openExternalUrl, useHosts, useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { localWebhook, webhookIntegration, type FlowNode, type LocalWebhookEvent, type WebhookMode } from "../shared/flow";
import type { WebhookSource } from "../shared/external-webhook";
import { Button, Field, Label, Row, type Colors } from "./flow-ui";

type Target = { run: string; node: string; visit: number };
type WaitingProps = {
  c: Colors; host: string; target: Target; mode: WebhookMode; refresh: () => Promise<unknown>;
};

type Props = Omit<WaitingProps, "target" | "mode"> & {
  node: Extract<FlowNode, { kind: "webhook" }>; run: string; visit: number; waiting: boolean;
};

export function WebhookControls({ c, host, run, node, visit, waiting, refresh }: Props) {
  const owner = useHosts().find(item => item.serverId === host);
  const target = { run, node: node.id, visit };
  const { source, event } = node;
  if (!source && !waiting) return null;
  return <View style={{ gap: 8 }}>
    {source && <SourceDetails c={c} source={source} mode={event}/>}
    <Label c={c}>{source ? "所属主机" : "运行主机上的测试页"} · {owner?.label || host}</Label>
    {waiting && (owner && owner.status !== "online"
      ? <Text style={{ color: c.statusWarning }}>{owner.status === "connecting" ? "正在连接运行主机…" : "运行主机未连接，恢复连接后可继续。"}</Text>
      : source ? <ExternalWebhookActions c={c} host={host} target={target} mode={event} refresh={refresh} source={source}/>
      : <LocalWebhookControls c={c} host={host} target={target} mode={event} refresh={refresh}/>)}
  </View>;
}

function SourceDetails({ c, source, mode }: { c: Colors; source: WebhookSource; mode: WebhookMode }) {
  const [openError, setOpenError] = useState("");
  if (source.kind === "custom") return <Label c={c}>自定义 · {source.topic}</Label>;
  const githubUrl = "https://github.com/" + source.repo + (source.runId ? "/actions/runs/" + source.runId : "/pull/" + source.pr);
  return <>
    <Text accessibilityRole="link" style={{ color: c.accent, fontSize: 14, textDecorationLine: "underline" }}
      onPress={() => { setOpenError(""); void openExternalUrl(githubUrl).catch(e => setOpenError(String(e))); }}>
      GitHub · {source.repo} · {source.runId ? "Actions #" + source.runId : "PR #" + source.pr}
    </Text>
    {!!openError && <Text selectable style={{ color: c.statusDanger }}>{openError}</Text>}
    {!source.runId && mode !== "comment" && <Label c={c} muted>检查名称 · {source.check}</Label>}
    {!source.runId && mode !== "check" && <Label c={c} muted>评论人 · {source.actor || source.repo.split("/")[0]}（/flow yes 或 /flow no）</Label>}
  </>;
}

function ExternalWebhookActions({ c, host, target, source, mode, refresh }: WaitingProps & { source: WebhookSource }) {
  const rpc = useRpc(webhookIntegration);
  const address = useQuery({
    queryKey: ["flow-webhook-address", host, target.run, target.node, target.visit],
    queryFn: async () => (await rpc({ ...target, action: "details" })).url,
    gcTime: 0, retry: false,
  });
  const copyAddress = useMutation({ mutationFn: (url: string) => copyText(url) });
  const copySecret = useMutation({
    mutationFn: async () => {
      const { secret } = await rpc({ ...target, action: "secret" });
      if (!secret) throw Error("运行主机未返回签名密钥。");
      await copyText(secret);
    },
    retry: false,
  });
  const check = useMutation({
    mutationFn: async () => (await rpc({ ...target, action: "check" })).detail,
    onSettled: () => refresh(), retry: false,
  });
  const url = address.isError ? undefined : address.data;
  return <>
    {address.isPending && <Label c={c} muted>正在获取接收地址…</Label>}
    {url && <>
      <Label c={c} muted>接收地址</Label>
      <Text selectable style={{ color: c.foreground, fontSize: 13 }}>{url}</Text>
      {url.startsWith("http://127.0.0.1:") && <Label c={c} muted>
        {source.kind === "github" ? "在 GitHub 填写公网 HTTPS 地址，将同一路径转发到这里。" : "其他设备投递时，将 HTTPS 入口的同一路径转发到这里。"}
      </Label>}
      <Row><Button c={c} title={copyAddress.isSuccess ? "地址已复制" : "复制接收地址"} onPress={() => copyAddress.mutate(url)}/>
        <Button c={c} disabled={copySecret.isPending} title={copySecret.isSuccess ? "签名密钥已复制" : "复制签名密钥"}
          onPress={() => copySecret.mutate()}/></Row>
    </>}
    {address.error && <><Text selectable style={{ color: c.statusDanger }}>{address.error.message}</Text>
      <Row><Button c={c} title="重新获取接收地址" disabled={address.isFetching} onPress={() => void address.refetch()}/></Row></>}
    {source.kind === "github" && mode !== "comment" &&
      <Row><Button c={c} title="核对当前检查" disabled={check.isPending} onPress={() => check.mutate()}/></Row>}
    {check.isPending && <Label c={c} muted>正在从 GitHub 读取结果…</Label>}
    {check.data && <Label c={c} muted>{check.data}</Label>}
    {(copyAddress.error || copySecret.error || check.error) && <Text selectable style={{ color: c.statusDanger }}>
      {(copyAddress.error || copySecret.error || check.error)?.message}</Text>}
  </>;
}

function LocalWebhookControls({ c, host, target, mode, refresh }: WaitingProps) {
  const rpc = useRpc(localWebhook);
  const address = useQuery({
    queryKey: ["flow-local-webhook", host, target.run, target.node, target.visit],
    queryFn: () => rpc(target),
    gcTime: 0, retry: false,
  });
  const copy = useMutation({ mutationFn: (url: string) => copyText(url) });
  const send = useMutation({
    mutationFn: (event: LocalWebhookEvent) => rpc({ ...target, event }),
    onSettled: () => refresh(),
    retry: false,
  });
  const [comment, setComment] = useState("");
  const url = address.isError ? undefined : address.data?.url;
  const disabled = !url || send.isPending || send.data?.result === "yes" || send.data?.result === "no";
  return <View style={{ gap: 8 }}>
    {url && <>
      <Text selectable style={{ color: c.foreground, fontSize: 13 }}>{url}</Text>
      <Row><Button c={c} title={copy.isSuccess && copy.variables === url ? "网址已复制" : "复制网址"} onPress={() => copy.mutate(url)}/></Row>
      {copy.error && <Text style={{ color: c.statusDanger }}>{copy.error.message}</Text>}
    </>}
    {address.isPending && <Label c={c} muted>正在获取测试网址…</Label>}
    {address.error && <><Text style={{ color: c.statusDanger }}>{address.error.message}</Text>
      <Row><Button c={c} title="重新获取网址" disabled={address.isFetching} onPress={() => void address.refetch()}/></Row></>}
    <Label c={c} muted>在运行主机上打开网址，或从当前设备发送模拟事件。</Label>
    {mode !== "comment" && <Row>
      <Button c={c} title="模拟测试通过" disabled={disabled} onPress={() => send.mutate({ type: "check", result: "success" })}/>
      <Button c={c} title="模拟测试失败" disabled={disabled} onPress={() => send.mutate({ type: "check", result: "failure" })}/>
    </Row>}
    {mode !== "check" && <>
      <Field c={c} title="模拟评论" hint="/flow yes 或 /flow no" value={comment} maxLength={500} onChange={setComment}/>
      <Row><Button c={c} title="发送模拟评论" disabled={disabled || !comment.trim()}
        onPress={() => send.mutate({ type: "comment", body: comment.trim() })}/></Row>
    </>}
    {send.isPending && <Label c={c} muted>正在发送…</Label>}
    {!!send.data?.detail && <Label c={c} muted>{send.data.detail}</Label>}
    {send.error && <Text style={{ color: c.statusDanger }}>{send.error.message}</Text>}
  </View>;
}
