import { Text } from "./flow-theme";
import { useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useHosts } from "@getpaseo/plugin/client";
import { canSync, flowVersion, peerInfoRpc } from "../shared/flow-replica";
import { hostRpcSources } from "./host-rpc";
import { Dialog, ToggleRow, type Colors } from "./flow-ui";
import { tr, trText } from "./i18n";

const subscribe = (listener: () => void) => hostRpcSources.subscribe(listener);
const connected = () => hostRpcSources.list().sort().join("\n");

/** The connected hosts with Flow other than this one, or none. A run on this host alone needs no choice. */
export function useFlowPeers(self: string): string[] {
  const list = useSyncExternalStore(subscribe, connected, connected);
  return list ? list.split("\n").filter(id => id !== self) : [];
}

/** Git hosts can run a newer version while the other machine is catching up. */
async function checkPeers(self:string,peers: readonly string[], label: (id: string) => string) {
  for (const id of peers) {
    const rpc = hostRpcSources.get(id);
    if (!rpc) throw Error(tr("主机 {v} 未连接或没有运行 Flow",{v:label(id)}));
    const info = await rpc(peerInfoRpc, {});
    if (info.host !== id) throw Error(tr("主机 {v} 报告的身份与连接不符",{v:label(id)}));
    const local=canSync(info)?undefined:await hostRpcSources.get(self)?.(peerInfoRpc,{});
    if (!canSync(info,local?.host===self && local.development===true))
      throw Error(tr("主机 {v} 的 Flow 版本是 {version}，本机是 {flowVersion}。请把参与主机升级到同一版本",{v:label(id),version:info.version,flowVersion}));
  }
}

/**
 * The hosts that keep a live copy of the run, chosen before it starts. This host and every host the graph uses are
 * required. The choice stays fixed for the run.
 */
export function StartHostsDialog({c, self, needed, onStart, onClose}: {
  c: Colors; self: string; needed: readonly string[]; onStart: (hosts: string[]) => void; onClose: () => void;
}) {
  const hosts = useHosts();
  const peers = useFlowPeers(self);
  const [extra, setExtra] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const label = (id: string) => hosts.find(host => host.serverId === id)?.label || id;
  const rows = [...new Set([...needed, ...peers])].filter(id => id !== self);
  const chosen = rows.filter(id => needed.includes(id) || extra.includes(id));
  const missing = needed.filter(id => !peers.includes(id));
  async function start() {
    setBusy(true); setError("");
    try {
      await checkPeers(self, chosen, label);
      onStart([self, ...chosen]);
    } catch (cause) {
      setError(trText(cause instanceof Error ? cause.message : String(cause)));
    } finally { setBusy(false); }
  }
  return <Dialog c={c} title={tr("选择参与主机")} busy={busy} error={error || (missing.length ? tr("请先连接 {v}，并确认它运行着 Flow。",{v:missing.map(label).join("、")}) : "")}
    onClose={onClose} actions={[{title:tr("取消"), onPress:onClose},
      {title:tr("开始运行"), tone:"primary", onPress:() => { if (!missing.length) void start(); }}]}
    message={<View style={{gap:8}}>
      <Text style={{color:c.foregroundMuted, fontSize:12, lineHeight:17}}>{tr("每台参与主机都保存一份实时运行记录，各自推进自己的节点。运行开始后不能增减主机。")}</Text>
      <ToggleRow c={c} title={label(self)} detail={tr("本机 · 发起本次运行")} value disabled onChange={() => {}}/>
      {rows.map(id => <ToggleRow key={id} c={c} title={label(id)} value={chosen.includes(id)} disabled={needed.includes(id) || !peers.includes(id)}
        detail={!peers.includes(id) ? tr("未连接或没有运行 Flow") : needed.includes(id) ? tr("图中有节点在这台主机上执行") : tr("运行中可以在这台主机上追加节点")}
        onChange={value => setExtra(current => value ? [...current, id] : current.filter(other => other !== id))}/>)}
    </View>}/>;
}
