import { Text, View } from "react-native";
import { useHosts } from "@getpaseo/plugin/client";
import type { Run } from "../shared/flow";
import type { Colors } from "./flow-ui";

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
  const parts = replica.hosts.map(id => name(id) + (id === replica.home ? "（发起）" : "") + (reachable(id) ? "" : "（未连接）"));
  const owner = node ? replica.owners[node] : undefined;
  return <View style={{paddingHorizontal:16, paddingBottom:8}}>
    <Text numberOfLines={2} style={{color:c.foregroundMuted, fontSize:12, lineHeight:17}}>
      {"参与主机 · " + parts.join("、") + (owner ? " · 本节点在 " + name(owner) + " 上运行" : "")}
    </Text>
  </View>;
}
