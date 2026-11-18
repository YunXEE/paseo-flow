import type { ProcessGroup } from "../../shared/monitor";

export interface RawProcess {
  pid: number; parentPid: number; name: string; command: string; path: string;
  started: string; cpuTime: number; memoryBytes: number;
}
type App = Pick<ProcessGroup, "id" | "label" | "category">;
const app = (id: string, label: string, category: App["category"]): App => ({ id, label, category });

export function identifyProcess(p: RawProcess): App | null {
  const name = p.name.toLowerCase().replace(/\.exe$/, "");
  const path = (p.path || "").replace(/\\/g, "/").toLowerCase();
  const command = (p.command || "").replace(/\\/g, "/").toLowerCase();
  if (/^codex(?:-.*)?$/.test(name)) return app("codex", "Codex", "agent");
  if (/^(pi|omp|oh-my-pi)$/.test(name)) return app("pi", "Pi / OMP", "agent");
  if (/^(claude|kimi|aider)(?:-.*)?$/.test(name)) return app(name.split("-")[0], name.split("-")[0], "agent");
  if (/^(node|nodejs|bun|deno|paseo)$/.test(name)) {
    if (/(?:\/|@)openai\/codex\//.test(command)) return app("codex", "Codex", "agent");
    if (/(?:pi-coding-agent|pi-agent|oh-my-pi)\/|\/\.pi\/.*\/(?:dist|bin)\/|\/@oh-my-pi\//.test(command)) return app("pi", "Pi / OMP", "agent");
    if (/\/@anthropic-ai\/claude-code\//.test(command)) return app("claude", "Claude Code", "agent");
  }
  if (/^(rider|rider64|jetbrains\.rider.*|jetbrains\.resharper.*|resharperhost.*)$/.test(name) ||
      (/^(dotnet|java|javaw)$/.test(name) && /jetbrains.*rider|\/rider[^/]*\//.test(path + " " + command))) return app("rider", "Rider", "rider");
  if (/^(unity|unity hub|unityshadercompiler|unitypackagemanager|unitycrashhandler.*|unitylicensingclient)$/.test(name)) return app("unity", "Unity", "unity");
  if (/^paseo(?:-.*)?$/.test(name) ||
      (/^(node|nodejs|bun)$/.test(name) && /\/@getpaseo\/|\/paseo\/|paseo.*(?:daemon|terminal-worker)/.test(path + " " + command))) return app("paseo", "Paseo", "paseo");
  return null;
}

// CPU = fraction of the entire machine. Creation time is part of the identity to reject PID reuse.
export class ProcessTracker {
  private previous = new Map<number, { started: string; time: number }>();
  private at = 0;
  reset() { this.previous.clear(); this.at = 0; }
  sample(raw: RawProcess[], at: number, cores: number): ProcessGroup[] {
    const elapsed = (at - this.at) / 1000;
    const byPid = new Map(raw.map((p) => [p.pid, p]));
    const direct = new Map(raw.map((p) => [p.pid, identifyProcess(p)]));
    const groups = new Map<string, ProcessGroup>();
    const next = new Map<number, { started: string; time: number }>();
    for (const p of raw) {
      next.set(p.pid, { started: p.started, time: p.cpuTime });
      let owner = direct.get(p.pid) ?? null;
      const inherited = !owner;
      const seen = new Set([p.pid]);
      let ancestor = p.parentPid;
      while (!owner && ancestor && !seen.has(ancestor)) {
        seen.add(ancestor);
        owner = direct.get(ancestor) ?? null;
        ancestor = byPid.get(ancestor)?.parentPid ?? 0;
      }
      if (!owner) continue;
      const previous = this.previous.get(p.pid);
      const cpu = previous && previous.started === p.started && elapsed > 0 && this.at > 0 && p.cpuTime >= previous.time
        ? Math.min(100, Math.max(0, (p.cpuTime - previous.time) / 10_000_000 / elapsed / Math.max(1, cores) * 100)) : null;
      const group = groups.get(owner.id) ?? { ...owner, cpu: null, memoryBytes: 0, processes: [] };
      if (cpu !== null) group.cpu = (group.cpu ?? 0) + cpu;
      group.memoryBytes += Math.max(0, p.memoryBytes);
      group.processes.push({ pid: p.pid, parentPid: p.parentPid, name: p.name, started: p.started,
        cpu, memoryBytes: Math.max(0, p.memoryBytes), inherited });
      groups.set(group.id, group);
    }
    this.previous = next;
    this.at = at;
    for (const group of groups.values()) {
      if (group.cpu !== null) group.cpu = Math.min(100, group.cpu);
      group.processes.sort((a, b) => (b.cpu ?? -1) - (a.cpu ?? -1) || b.memoryBytes - a.memoryBytes);
    }
    return [...groups.values()].sort((a, b) => (b.cpu ?? -1) - (a.cpu ?? -1));
  }
}
