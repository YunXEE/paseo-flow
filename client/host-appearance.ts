import { useMemo, useSyncExternalStore } from "react";

// Foreground pairs (light, dark) from Paseo's identity-colors. The swatch in
// Settings is a fill color; sidebar text and icons use these foregrounds.
const foregrounds = {
  violet: ["#6d49b5", "#a392d5"], sky: ["#3d6985", "#6aa6ce"],
  emerald: ["#3e6e5d", "#6cae96"], orange: ["#845838", "#cc8f64"],
  pink: ["#974168", "#d87da3"], indigo: ["#5251c2", "#9299d5"],
  teal: ["#3e6d6c", "#6cacab"], red: ["#9c4243", "#d88381"],
  amber: ["#716239", "#b29d64"], blue: ["#39649e", "#7ba1d5"],
} as const;

export type HostAppearance = { color?: string; icon?: string | null; badgeDisplay?: "name" | "icon" | "hidden" | null };
type HostProfile = { serverId: string; appearance?: HostAppearance };
export type HostBadge = { label: string; appearance?: HostAppearance; machineKind?: string | null };

const glyphs = {
  server: "Server", laptop: "Laptop", desktop: "Monitor", mini: "Computer", workstation: "PcCase",
  cloud: "Cloud", container: "Container", board: "Cpu", terminal: "Terminal",
} as const;
export type HostGlyph = typeof glyphs[keyof typeof glyphs];

export function hostGlyph(host: HostBadge): HostGlyph {
  for (const value of [host.appearance?.icon, host.machineKind]) {
    const key = typeof value==="string" ? value.trim() : "";
    if (key && Object.hasOwn(glyphs, key)) return glyphs[key as keyof typeof glyphs];
  }
  return "Server";
}

export function hostForeground(appearance: HostAppearance | undefined, dark: boolean, muted: string) {
  const color = appearance?.color;
  return color && Object.hasOwn(foregrounds, color)
    ? foregrounds[color as keyof typeof foregrounds][dark ? 1 : 0] : muted;
}

// Paseo 0.16.2's public useHosts() omits device appearance and suppresses
// appearance-only updates. Observe its backing host list once per surface.
export interface SidebarHostClient {
  readonly isConnected: boolean;
  getLastServerInfoMessage(): {
    serverId: string;
    machineKind?: string | null;
    features?: { projectRemove?: boolean };
  } | null;
  removeProject(projectId: string): Promise<unknown>;
}
interface HostRegistry {
  getHosts(): readonly HostProfile[];
  subscribeHostList(listener: () => void): () => void;
  getClient?(serverId: string): SidebarHostClient | null;
}
function registry(): Partial<HostRegistry> | undefined {
  return (globalThis as { __paseoHostRuntimeStore?: Partial<HostRegistry> }).__paseoHostRuntimeStore;
}
const empty: readonly HostProfile[] = [];
const getProfiles = () => {
  const store=registry();
  const profiles=typeof store?.getHosts==="function" ? store.getHosts() : undefined;
  return Array.isArray(profiles) ? profiles as readonly HostProfile[] : empty;
};
const subscribe = (listener: () => void) => {
  const store=registry();
  return typeof store?.subscribeHostList==="function" ? store.subscribeHostList(listener) : () => {};
};

export function getSidebarHostClient(serverId: string) {
  const store=registry();
  return typeof store?.getClient==="function" ? store.getClient(serverId) : null;
}

export function detectedHostKind(serverId: string) {
  return getSidebarHostClient(serverId)?.getLastServerInfoMessage?.()?.machineKind;
}

export function useHostAppearances() {
  const profiles = useSyncExternalStore(subscribe, getProfiles, () => empty);
  return useMemo(() => new Map(profiles.filter(p=>typeof p?.serverId==="string").map(p=>[p.serverId,p.appearance])), [profiles]);
}
