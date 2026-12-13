import type { getPaseoClient } from "@getpaseo/plugin/client";

// Paseo's host API as the SDK hands it out, and the shapes Flow reads from it. They come from the SDK, so Flow
// follows the API of the Paseo it runs in without importing Paseo's client package.
export type PaseoApi = ReturnType<typeof getPaseoClient>;
export type PaseoAgentListOptions = NonNullable<Parameters<PaseoApi["agents"]["list"]>[0]>;
export type PaseoAgentListResult = Awaited<ReturnType<PaseoApi["agents"]["list"]>>;
export type PaseoWorkspaceListResult = Awaited<ReturnType<PaseoApi["workspaces"]["list"]>>;
export type PaseoWorkspace = PaseoWorkspaceListResult["entries"][number];
export type PaseoWorkspaceUpdate = Parameters<Parameters<PaseoApi["workspaces"]["subscribe"]>[0]>[0];
export type PaseoWorkspaceSubscription = NonNullable<PaseoWorkspaceListResult["subscription"]>;
export type PaseoProject = Awaited<ReturnType<PaseoApi["projects"]["list"]>>["projects"][number];
export type PaseoProjectUpdate = Parameters<Parameters<PaseoApi["projects"]["subscribe"]>[0]>[0];
