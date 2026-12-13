import type { PluginHandlerContext } from "@getpaseo/plugin/server";

// Paseo's host API as the SDK hands it to handlers and hooks, and the shapes Flow reads from it. They come from the
// SDK, so Flow follows the API of the Paseo it runs in without importing Paseo's client package.
export type PaseoApi = PluginHandlerContext["paseo"];
type AgentHandle = ReturnType<PaseoApi["agents"]["ref"]>;
export type PaseoAgentConfig = Parameters<PaseoApi["agents"]["create"]>[0]["config"];
export type PaseoAgentSendOptions = NonNullable<Parameters<AgentHandle["send"]>[1]>;
export type PaseoAgentListOptions = NonNullable<Parameters<PaseoApi["agents"]["list"]>[0]>;
