import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isLocalHostTarget, parseHostTarget } from "@getpaseo/protocol/host-target";

/** Prefer the running supervisor's owner socket. Never redirect a local credential to an explicit URL. */
export async function smokeHost(env: NodeJS.ProcessEnv = process.env, read = (path: string) => readFile(path, "utf8")) {
  const home = env.PASEO_HOME || join(homedir(), ".paseo");
  if (env.PASEO_URL) return {host:env.PASEO_URL, auth:env.PASEO_PASSWORD ? {password:env.PASEO_PASSWORD} : {}};
  const instance = JSON.parse(await read(join(home, "paseo.pid")));
  if (instance.ownerEndpoint) {
    const target = parseHostTarget(instance.ownerEndpoint);
    if (target.kind !== "socket" || !target.socketPath || !isLocalHostTarget(target)) {
      throw Error("Paseo ownerEndpoint 必须是本机套接字或命名管道");
    }
    return {host:String(instance.ownerEndpoint), auth:{}};
  }
  // Pre-IPC 0.21 hosts advertise only their local listener.
  const host = instance.listen;
  if (typeof host !== "string" || !isLocalHostTarget(parseHostTarget(host))) {
    throw Error("找不到本机 Paseo 监听地址，请通过 PASEO_URL 指定目标");
  }
  if (env.PASEO_PASSWORD) return {host, auth:{password:env.PASEO_PASSWORD}};
  const legacyLocalCredential = (await read(join(home, "local-credential"))).trim();
  return {host, auth:{legacyLocalCredential}};
}
