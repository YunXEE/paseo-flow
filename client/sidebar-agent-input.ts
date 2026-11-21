class SidebarAgentInput {
  private readonly byHost = new Map<string, Set<string>>();
  private readonly listeners = new Set<() => void>();

  has(hostId: string, agentId: string) {
    return this.byHost.get(hostId)?.has(agentId) ?? false;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  // Keep only IDs, and keep each installation's cleanup separate from its replacement.
  source() {
    const waiting = new Set<string>();
    let hostId: string | undefined, closed = false;
    const current = () => hostId !== undefined && this.byHost.get(hostId) === waiting;
    const notify = () => this.listeners.forEach(listener => listener());
    return {
      attach: (host: string) => {
        if (closed || hostId !== undefined) return;
        hostId = host;
        this.byHost.set(host, waiting);
        notify();
      },
      set: (id: string, pending: boolean) => {
        if (closed || waiting.has(id) === pending) return;
        if (pending) waiting.add(id); else waiting.delete(id);
        if (current()) notify();
      },
      dispose: () => {
        closed = true;
        if (hostId !== undefined && current()) { this.byHost.delete(hostId); notify(); }
        waiting.clear();
      },
    };
  }
}

// The sidebar can render agents from several separately loaded plugin installations.
const inputKey = Symbol.for("paseo-flow.sidebar-agent-input.v1");
const renderer = globalThis as typeof globalThis & { [inputKey]?: SidebarAgentInput };
export const sidebarAgentInput = renderer[inputKey] ??= new SidebarAgentInput();
