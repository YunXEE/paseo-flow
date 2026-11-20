import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createHostChannelTransport, createHostClient, parseHostTarget } from "@getpaseo/client/node";

// Use Paseo's read-only daemon connection for native requests outside the plugin facade.
export async function withHostReadClient<T>(host: string | null, read: (client: DaemonClient) => Promise<T>): Promise<T> {
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  const runtime = JSON.parse(await readFile(join(home, "paseo.pid"), "utf8")) as { listen: string; serverId: string };
  const target = parseHostTarget(runtime.listen);
  if (target.kind !== "socket" || target.offer) throw Error("无法识别 Paseo 本机端点");
  let connection = runtime.listen;
  if (!target.socketPath) {
    const endpoint = new URL(target.url);
    endpoint.hostname = endpoint.hostname.includes(":") ? "[::1]" : "127.0.0.1";
    connection = endpoint.toString();
  }
  const scope = "coco-read-" + randomUUID();
  const local = createHostClient(connection, {
    clientId: scope, clientType: "cli", sessionPermissions: ["daemon.read", "workspace.read"],
    localCredential: async () => (await readFile(join(home, "local-credential"), "utf8")).trim(),
    reconnect: { enabled: false }, connectTimeoutMs: 5000,
  });
  let source = local;
  try {
    await local.connect();
    if (host && host !== runtime.serverId) {
      source = new DaemonClient({ url: "ws://routed-host/ws", clientId: scope, sessionPermissions: ["daemon.read", "workspace.read"],
        transportFactory: createHostChannelTransport(local, host, scope, null),
        reconnect: { enabled: false }, connectTimeoutMs: 5000 });
      await source.connect();
    }
    return await read(source);
  } finally {
    try { if (source !== local) await source.close(); }
    finally { await local.close(); }
  }
}
