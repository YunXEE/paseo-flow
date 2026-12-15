import assert from "node:assert/strict";
import test from "node:test";
import type { PaseoApi, PaseoProject, PaseoWorkspace, PaseoWorkspaceUpdate } from "./paseo-types";
import { watchSidebarDirectory, type HostDirectory } from "./sidebar-directory-stream";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(ok => { resolve = ok; });
  return { promise, resolve };
}
const row = (id: string, title = id) => ({ id, title, projectId: "project", scripts: [] }) as unknown as PaseoWorkspace;
const page = (entries: PaseoWorkspace[], nextCursor: string | null = null) => ({ entries, pageInfo: { nextCursor } });
type Observer = { snapshot(value: { subscriptionId: string }): void; update(message: unknown): void };
function subscription(id: string) {
  let observer: Observer | undefined;
  return {
    released: 0, subscriptionId: id, ready: Promise.resolve({ subscriptionId: id }),
    subscribe(value: Observer) { observer = value; value.snapshot({ subscriptionId: id }); return () => { observer = undefined; }; },
    async release() { this.released++; },
    update(type: string, payload: unknown) { observer?.update({ type, payload }); },
    reconnected() { observer?.snapshot({ subscriptionId: id + "-reconnected" }); },
  };
}
function host(project: Partial<PaseoProject> = { projectId: "project" }) {
  const events = subscription("events"), workspaces = subscription("directory");
  const first = deferred<ReturnType<typeof page>>(), next = deferred<ReturnType<typeof page>>();
  let listener: ((update: PaseoWorkspaceUpdate) => void) | undefined;
  const reads: string[] = [];
  const api = {
    observeEvents: () => events,
    projects: { list: async () => { reads.push("projects"); return { projects: [project] }; } },
    workspaces: {
      subscribe(fn: typeof listener) { listener = fn; return () => { listener = undefined; }; },
      async list(options: { subscribe?: object; page: { cursor?: string } }) {
        reads.push(options.page.cursor || "first");
        if (options.subscribe) return { ...await first.promise, subscriptionId: "directory", subscription: workspaces };
        return next.promise;
      },
    },
  } as unknown as PaseoApi;
  return { api, first, next, events, workspaces, reads, early(update: PaseoWorkspaceUpdate) { listener?.(update); } };
}

test("订阅回执前和分页中到达的增量都保留；后续更新不重新请求目录", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = host();
  let directory: HostDirectory | undefined;
  const stop = watchSidebarDirectory(() => h.api, update => { directory = update(directory); });
  t.after(stop);
  await tick();
  h.early({ kind: "upsert", subscriptionId: "another-list", workspace: row("foreign") });
  h.early({ kind: "upsert", subscriptionId: "directory", workspace: row("a", "new") });
  h.first.resolve(page([row("a", "old")], "more"));
  await tick();
  const stable = row("b");
  h.workspaces.update("workspace_update", { kind: "remove", id: "removed" });
  h.events.update("script_status_update", { workspaceId: "b", scripts: [{ scriptName: "live" }] });
  h.next.resolve(page([stable, row("removed")]));
  await tick();
  assert.equal(directory?.rows.a.title, "new");
  assert.deepEqual(Object.keys(directory!.rows).sort(), ["a", "b"]);
  assert.equal(directory!.rows.b.scripts[0].scriptName, "live");
  const unchanged = directory!.rows.b;
  h.workspaces.update("workspace_update", { kind: "upsert", workspace: row("a", "again") });
  h.events.update("project.update", { kind: "upsert", project: { projectId: "project", projectDisplayName: "renamed" } });
  t.mock.timers.tick(120);
  assert.equal(directory!.rows.b, unchanged);
  assert.equal(directory!.rows.a.title, "again");
  assert.equal(directory!.projects.project.projectDisplayName, "renamed");
  assert.deepEqual(h.reads, ["first", "projects", "more"]);
});

test("关闭侧栏后迟到的首屏订阅立即释放，不发布快照", async () => {
  const h = host();
  let writes = 0;
  const stop = watchSidebarDirectory(() => h.api, () => { writes++; });
  await tick();
  stop();
  h.first.resolve(page([row("old")]));
  await tick();
  assert.equal(writes, 0);
  assert.equal(h.events.released, 1);
  assert.equal(h.workspaces.released, 1);
  assert.deepEqual(h.reads, ["first"]);
});

test("分页中断线重连时，旧连接返回的分页不会覆盖新快照", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const old = host(), fresh = host();
  let attempts = 0, directory: HostDirectory | undefined;
  const stop = watchSidebarDirectory(() => (++attempts === 1 ? old : fresh).api, update => { directory = update(directory); });
  await tick();
  old.first.resolve(page([row("old")], "more"));
  await tick();
  old.events.reconnected();
  t.mock.timers.tick(1);
  fresh.first.resolve(page([row("fresh")]));
  await tick();
  old.next.resolve(page([row("stale")]));
  await tick();
  assert.deepEqual(Object.keys(directory!.rows), ["fresh"]);
  stop();
  for (const h of [old, fresh]) {
    assert.equal(h.events.released, 1);
    assert.equal(h.workspaces.released, 1);
  }
});

test("项目图标 · 目录保留手设图标更新直到重连快照替换，忽略旧连接的迟到事件", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const project: PaseoProject = { projectId: "project", projectKey: "remote:orbit", projectDisplayName: "Orbit",
    projectRootPath: "/orbit", projectKind: "git" };
  const automatic = { ...project, projectIconRevision: "auto-1" };
  const manual = { ...project, projectCustomIconRevision: "upload-1" };
  const old = host(automatic), fresh = host(project);
  let api = old.api, directory: HostDirectory | undefined;
  t.after(watchSidebarDirectory(() => api, update => { directory = update(directory); }));
  await tick();
  old.first.resolve(page([row("w")]));
  await tick();
  assert.deepEqual(directory?.projects.project, automatic);

  old.events.update("project.update", { kind: "upsert", project: manual });
  t.mock.timers.tick(120);
  assert.deepEqual(directory?.projects.project, manual);
  assert.deepEqual(old.reads, ["first", "projects"]);

  api = fresh.api;
  old.events.reconnected();
  t.mock.timers.tick(1);
  await tick();
  assert.deepEqual(directory?.projects.project, manual);
  fresh.first.resolve(page([row("w")]));
  await tick();
  assert.deepEqual(directory?.projects.project, project);
  old.events.update("project.update", { kind: "upsert", project: automatic });
  t.mock.timers.tick(120);
  assert.deepEqual(directory?.projects.project, project);
  assert.deepEqual(fresh.reads, ["first", "projects"]);
});
