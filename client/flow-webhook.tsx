import { useState } from "react";
import { Text, View } from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useHosts, useRpc } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { localWebhook, type LocalWebhookEvent, type WebhookMode } from "../shared/flow";
import { Button, Field, Label, Row, type Colors } from "./flow-ui";

type Props = {
  c: Colors; host: string; run: string; node: string; visit: number;
  mode: WebhookMode; refresh: () => Promise<unknown>;
};

export function WebhookControls({ c, host, run, node, visit, mode, refresh }: Props) {
  const rpc = useRpc(localWebhook);
  const hostLabel = useHosts().find(item => item.serverId === host)?.label;
  const target = { run, node, visit };
  const address = useQuery({
    queryKey: ["flow-local-webhook", host, run, node, visit],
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
    <Label c={c}>运行主机上的测试页{hostLabel && " · " + hostLabel}</Label>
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
