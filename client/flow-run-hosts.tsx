import { Text } from "./flow-theme";
import { View } from "react-native";
import { useHosts } from "@getpaseo/plugin/client";
import type { Run } from "../shared/flow";
import type { Colors } from "./flow-ui";
import { tr } from "./i18n";

/**
 * The hosts that keep a copy of a run shared by several hosts, the one that started it, and the ones this client
 * can't reach. The selected node names the host it runs on.
 */
export function RunHosts({c, run, node}: {c: Colors; run: Run; node?: string}) {
  const hosts = useHosts();
  const replica = run.replica;
  if (!replica) return null;
  const name = (id: string) => hosts.find(host => host.serverId === id)?.label || id;
  const reachable = (id: string) => id === replica.self || hosts.find(host => host.serverId === id)?.status === "online";
  const parts = replica.hosts.map(id => name(id) + (id === replica.home ? tr("（发起）") : "") + (reachable(id) ? "" : tr("（未连接）")));
  const owner = node ? replica.owners[node] : undefined;
  return <View style={{paddingHorizontal:16, paddingBottom:8}}>
    <Text numberOfLines={2} style={{color:c.foregroundMuted, fontSize:12, lineHeight:17}}>
      {tr("参与主机 · {v}{v2}",{v:parts.join("、"),v2:(owner ? tr(" · 本节点在 {v} 上运行",{v:name(owner)}) : "")})}
    </Text>
  </View>;
}
