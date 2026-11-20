import type {
  OwnedSubscription, PaseoApi, PaseoProject, PaseoProjectUpdate, PaseoWorkspace,
  PaseoWorkspaceListResult, PaseoWorkspaceUpdate,
} from "@getpaseo/client";

export interface HostDirectory {
  rows: Record<string, PaseoWorkspace>;
  projects: Record<string, PaseoProject>;
}

type DirectoryUpdate = PaseoWorkspaceUpdate | PaseoProjectUpdate |
  { kind: "scripts"; workspaceId: string; scripts: PaseoWorkspace["scripts"] };
type Publish = (update: (previous: HostDirectory | undefined) => HostDirectory | undefined) => void;
const pageSize = 200;
const batchSize = 256;

export function applyDirectoryUpdates(base: HostDirectory, changes: readonly DirectoryUpdate[]): HostDirectory {
  let { rows, projects } = base;
  function putWorkspace(id: string, row?: PaseoWorkspace) {
    if (rows[id] === row) return;
    if (rows === base.rows) rows = { ...rows };
    if (row) rows[id] = row; else delete rows[id];
  }
  function putProject(id: string, project?: PaseoProject) {
    if (projects[id] === project) return;
    if (projects === base.projects) projects = { ...projects };
    if (project) projects[id] = project; else delete projects[id];
  }
  for (const update of changes) {
    if (update.kind === "scripts") {
      const row = rows[update.workspaceId];
      if (row) putWorkspace(row.id, { ...row, scripts: update.scripts });
    } else if (update.kind === "upsert") {
      if ("project" in update) putProject(update.project.projectId, update.project);
      else putWorkspace(update.workspace.id, update.workspace);
    } else if ("projectId" in update) {
      putProject(update.projectId);
      for (const row of Object.values(rows)) if (row.projectId === update.projectId) putWorkspace(row.id);
    } else {
      putWorkspace(update.id);
      if (update.emptyProject) putProject(update.emptyProject.projectId, update.emptyProject);
      if (update.removedProjectId) putProject(update.removedProjectId);
    }
  }
  return rows === base.rows && projects === base.projects ? base : { rows, projects };
}

async function readDirectory(api: PaseoApi, current: () => boolean, first?: PaseoWorkspaceListResult) {
  const rows: HostDirectory["rows"] = Object.create(null);
  const collect = async () => {
    let page = first ?? await api.workspaces.list({ page: { limit: pageSize } });
    while (current()) {
      for (const row of page.entries) rows[row.id] = row;
      const cursor = page.pageInfo.nextCursor;
      if (!cursor) break;
      page = await api.workspaces.list({ page: { limit: pageSize, cursor } });
    }
  };
  const [catalog] = await Promise.all([api.projects.list(), collect()]);
  const projects = Object.fromEntries(catalog.projects.map(project => [project.projectId, project]));
  return { rows, projects };
}

/** One live directory per online host. Keep the last complete cache while reconnecting. */
export function watchSidebarDirectory(getApi: () => PaseoApi, publish: Publish): () => void {
  let revision = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let release = () => {};
  function stop() {
    revision++;
    clearTimeout(retry);
    release();
    release = () => {};
  }
  async function connect() {
    const attempt = ++revision;
    const current = () => attempt === revision;
    let workspace: OwnedSubscription<PaseoWorkspaceListResult> | undefined;
    let events: ReturnType<PaseoApi["observeEvents"]> | undefined;
    let stopWorkspaceListener: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let changes: DirectoryUpdate[] = [];
    let hydrating = true, missed = false;
    release = () => {
      clearTimeout(timer);
      stopWorkspaceListener?.();
      void workspace?.release().catch(() => {});
      void events?.release().catch(() => {});
    };
    function flush() {
      clearTimeout(timer);
      timer = undefined;
      const batch = changes;
      changes = [];
      if (batch.length) publish(base => base && applyDirectoryUpdates(base, batch));
    }
    function receive(update: DirectoryUpdate) {
      if (!current() || missed) return;
      if (changes.length === batchSize) {
        if (hydrating) { missed = true; return; }
        flush();
      }
      changes.push(update);
      if (!hydrating && timer === undefined) timer = setTimeout(flush, 100);
    }
    function reconnect() {
      if (!current()) return;
      stop();
      retry = setTimeout(() => void connect(), 0);
    }
    // Older hosts may support one-shot requests but decline a subscription.
    async function fallback() {
      if (!current()) return;
      stop();
      const token = revision;
      const valid = () => revision === token;
      try {
        const snapshot = await readDirectory(getApi(), valid);
        if (valid()) publish(() => snapshot);
      } catch { /* The previous complete snapshot stays available during reconnect. */ }
      if (valid()) retry = setTimeout(() => void connect(), 15000);
    }
    try {
      const api = getApi();
      events = api.observeEvents(["project.update", "script_status_update"]);
      let eventId: string | undefined;
      events.subscribe({
        snapshot(snapshot) {
          if (eventId !== undefined && eventId !== snapshot.subscriptionId) reconnect();
          eventId = snapshot.subscriptionId;
        },
        update(message) {
          if (message.type === "project.update") receive(message.payload);
          else if (message.type === "script_status_update") receive({ kind: "scripts", ...message.payload });
        },
        error: () => void fallback(),
      });
      await events.ready;
      if (!current()) return;
      // The SDK forwards workspace updates before list() resolves. Its internal observer
      // consumes them, so subscribing only to the returned handle can miss early updates.
      stopWorkspaceListener = api.workspaces.subscribe(receive);
      const first = await api.workspaces.list({ subscribe: {}, page: { limit: pageSize } });
      workspace = first.subscription;
      if (!current()) { void workspace.release().catch(() => {}); return; }
      stopWorkspaceListener();
      stopWorkspaceListener = undefined;
      changes = changes.filter(update => !("workspace" in update || (update.kind === "remove" && "id" in update))
        || !update.subscriptionId || update.subscriptionId === first.subscriptionId);
      // Handle snapshots carry a new subscription ID when the connection is restored.
      workspace.subscribe({
        snapshot(value) { if (value.subscriptionId !== first.subscriptionId) reconnect(); },
        update(message) { if (message.type === "workspace_update") receive(message.payload); },
        error: () => void fallback(),
      });
      let page: PaseoWorkspaceListResult | undefined = first;
      while (current()) {
        const snapshot = await readDirectory(api, current, page);
        if (!current()) return;
        if (!missed) {
          const result = applyDirectoryUpdates(snapshot, changes);
          changes = [];
          hydrating = false;
          publish(() => result);
          return;
        }
        // Busy hosts can exceed the bootstrap buffer. Fetch a fresh baseline, then replay again.
        changes = [];
        missed = false;
        page = undefined;
      }
    } catch { await fallback(); }
  }
  void connect();
  return stop;
}
