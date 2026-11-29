import assert from "node:assert/strict";
import { test } from "node:test";
import { displaySchema, defaultDisplay, formatRowTime, projectCatalog, reorder, sidebarSections, workspaceOrder, type DirectoryRow, type SidebarDisplay } from "./sidebar-display";
import type { PluginClientContext, ProjectRef } from "@getpaseo/plugin/client";
import { hostRpcSources } from "./host-rpc";
import { readPlacementArtwork, selectProjectArtwork } from "./sidebar-project-icons";
import { hostForeground } from "./host-appearance";
import { removeSidebarProject } from "./sidebar-project-remove";

const placements = [
  { key: "win/u", hostId: "win", name: "Umbra", identity: "remote:u" },
  { key: "mac/u", hostId: "mac", name: "Umbra", identity: "remote:u" },
  { key: "win/e", hostId: "win", name: "Empty" },
];
const projects = projectCatalog(placements);
test("project removal uses every confirmed host's own client and never expands the target list", async () => {
  const targets = [
    { hostId: "win", projectId: "win-project", label: "Windows" },
    { hostId: "mac", projectId: "mac-project", label: "Mac" },
  ];
  const calls: string[] = [];
  const getClient = (hostId: string) => ({
    isConnected: true,
    getLastServerInfoMessage: () => ({ serverId: hostId, features: { projectRemove: true } }),
    async removeProject(id: string) { calls.push(hostId + "/" + id); },
  });
  await removeSidebarProject([targets[0], targets[1], targets[1]], getClient);
  assert.deepEqual(calls, ["win/win-project", "mac/mac-project"]);
  calls.length = 0;
  await removeSidebarProject([targets[1]], getClient);
  assert.deepEqual(calls, ["mac/mac-project"]);

  for (const mac of [null, { ...getClient("mac"), isConnected: false }, getClient("win"), {
    ...getClient("mac"), getLastServerInfoMessage: () => ({ serverId: "mac", features: { projectRemove: false } }),
  }]) {
    calls.length = 0;
    await assert.rejects(removeSidebarProject(targets, id => id === "mac" ? mac : getClient(id)), /Mac/);
    assert.deepEqual(calls, []);
  }
  await assert.rejects(removeSidebarProject(targets, id => id === "mac" ? {
    ...getClient(id), async removeProject() { throw Error("permission denied"); },
  } : getClient(id)), /已移除：Windows。.*未确认移除：Mac（permission denied）/);
  assert.deepEqual(calls, ["win/win-project"]);
});
const day = (n: number) => new Date(2026, 10, n).toISOString();
test("host badges follow the configured identity in each theme and use muted text for unset or unknown colors", () => {
  assert.equal(hostForeground({color:"pink"}, true, "muted"), "#d87da3");
  assert.equal(hostForeground({color:"pink"}, false, "muted"), "#974168");
  assert.equal(hostForeground({color:"blue"}, true, "muted"), "#7ba1d5");
  for (const color of [undefined, "none", "future-color", "constructor"]) {
    assert.equal(hostForeground({color}, true, "muted"), "muted");
  }
});
const row = (n: number, extra: Partial<DirectoryRow> = {}): DirectoryRow => ({
  key: "row" + n, name: "Task " + n, placement: "win/u", hostId: "win", status: "done",
  created: day(n + 1), prompt: day(12 - n), statusAt: day(n + 2), ...extra,
});

test("real project placements merge across hosts, keep empty projects, and disambiguate two checkouts on one host", () => {
  assert.deepEqual(projects.map(p => [p.name, p.placements.length]), [["Empty", 1], ["Umbra", 2]]);
  const sameName = projectCatalog([...placements, { ...placements[0], key: "win/u2" }]);
  assert.equal(new Set(sameName.map(p => p.key)).size, 4);
  const filtered = sidebarSections(projects, [row(1), row(2, { placement: "mac/u", hostId: "mac" })], { ...defaultDisplay, hostFilters: ["mac"] });
  assert.deepEqual(filtered.map(g => [g.project?.placements[0].key, g.rows.map(r => r.key)]), [["mac/u", ["row2"]]]);
  assert.deepEqual(sidebarSections(projects, [], { ...defaultDisplay, projectFilters: ["missing"] }).map(g => g.project?.name), ["Empty", "Umbra"]);
});

test("missing artwork on the selected host uses the same repository's image across rows, sections and filters", () => {
  const [other, umbra] = projects;
  const images = new Map([
    ["win/u", { identity: '["win","u"]', image: "windows-art", custom: true }],
    ["mac/u", { identity: '["mac","u"]', image: null as string | null, custom: false }],
    ["win/e", { identity: '["win","e"]', image: null as string | null, custom: false }],
  ]);
  assert.deepEqual(selectProjectArtwork(umbra, images, "mac"), { identity: "remote:u", image: "windows-art" });
  images.set("mac/u", { identity: '["mac","u"]', image: "mac-art", custom: true });
  assert.equal(selectProjectArtwork(umbra, images, "mac").image, "mac-art");
  assert.equal(selectProjectArtwork(umbra, images, "win").image, "windows-art");
  assert.deepEqual(selectProjectArtwork({ ...other, name: "Umbra" }, images), { identity: '["win","e"]', image: null });
  const duplicates = projectCatalog([...placements, { ...placements[0], key: "win/clone" }]);
  assert.deepEqual(selectProjectArtwork(duplicates.find(g => g.placements[0].key === "win/u")!, images),
    { identity: '["win","u"]', image: "windows-art" });
});

test("independent client installations read the owning daemon even when project IDs collide; reloads replace only their own route", async () => {
  const ref = (hostId: string): ProjectRef => ({ kind: "project", key: hostId + ":same", hostId, id: "same" });
  const calls: string[] = [];
  const commands = (owner: string, art: string) => ({
    rpc: (async (_contract: unknown, input: { host: string; project: string }) => {
      calls.push(owner + "/" + input.host + "/" + input.project);
      return { identity: owner, image: art };
    }) as PluginClientContext["rpc"], openPanel() {}, openScreen() {},
  });
  const changes: string[] = [], stop = hostRpcSources.subscribe(h => changes.push(h));
  const win = hostRpcSources.register("win", commands("win", "A"));
  const firstMac = hostRpcSources.register("mac", commands("mac", "B"));
  const secondMac = hostRpcSources.register("mac", commands("mac", "C"));
  try {
    firstMac();
    const route = async () => { throw Error("the daemons aren't paired"); };
    assert.equal(await readPlacementArtwork(ref("mac"), undefined, route), "C");
    assert.equal(await readPlacementArtwork(ref("win"), undefined, route), "A");
    assert.deepEqual(calls, ["mac/mac/same", "win/win/same"]);
    assert.deepEqual(changes, ["win", "mac", "mac"]);
    secondMac();
    assert.equal(await readPlacementArtwork(ref("mac"), undefined, async id => "routed-" + id), "routed-same");
    assert.equal(hostRpcSources.get("mac"), undefined);
    assert(hostRpcSources.get("win"));
  } finally { firstMac(); secondMac(); win(); stop(); }
});

test("sort, background, pinning and project filters apply before rendering either grouping", () => {
  const input = [row(1), row(2), row(3, { pinned: day(6) }), row(4, { background: true })];
  const list = (patch: Partial<typeof defaultDisplay>) => sidebarSections(projects, input, { ...defaultDisplay, ...patch });
  assert.deepEqual(list({}).map(g => [g.kind, g.rows.map(r => r.key)]), [["pinned", ["row3"]], ["project", []], ["project", ["row2", "row1"]]]);
  assert.deepEqual(list({ sort: "lastPrompt", background: true }).at(-1)?.rows.map(r => r.key), ["row1", "row2", "row4"]);
  assert.deepEqual(list({ grouping: "status" }).map(g => g.rows.map(r => r.key)), [["row3"], ["row2", "row1"]]);
  assert.deepEqual(list({ projectFilters: [projects[0].key], grouping: "status" }), []);
  const order = reorder(["row1", "row2"], "row2", "row1");
  assert.deepEqual(list({ sort: "manual", order: { [projects[1].key]: order } }).at(-1)?.rows.map(r => r.key), order);
  assert.deepEqual(list({ projectOrder: [projects[1].key, projects[0].key] }).slice(1).map(g => g.project?.name), ["Umbra", "Empty"]);
  assert.deepEqual(reorder(["win-a", "win-b"], "win-b", "win-a", ["win-a", "mac", "win-b"]), ["win-b", "mac", "win-a"]);
});

test("first clickable workspaces keep their SDK snapshot order when extra host metadata arrives", () => {
  const entries = [
    row(1, { name: "【项目整理】", statusAt: day(10) }),
    row(9, { name: "A-09", statusAt: day(3), placement: "mac/u", hostId: "mac" }),
    row(3, { name: "Pinned", pinned: day(6) }), row(5, { name: "Pinned newer", pinned: day(9) }),
  ];
  const native = entries.map(item => ({
    ref: { kind: "workspace" as const, key: item.key, id: item.key, hostId: item.hostId },
    name: item.key, title: item.name, projectDisplayName: "Umbra",
    pinnedAt: item.pinned ?? null, statusEnteredAt: item.statusAt!, createdAt: item.created!, lastPromptAt: item.prompt!,
  }));
  for (const patch of [
    { grouping: "status" }, { sort: "created" }, { sort: "lastPrompt" },
    { sort: "manual", order: { [projects[1].key]: ["row1", "row9"] } }, { hostFilters: ["mac"] },
  ] satisfies Partial<SidebarDisplay>[]) {
    const prefs = { ...defaultDisplay, ...patch };
    const ordered = [...native].sort(workspaceOrder(prefs));
    const ranks = new Map(ordered.map((w, rank) => [w.ref.key, { rank, pinned: !!w.pinnedAt }]));
    const cold = entries.map(({ key, hostId, placement, status }) => ({ key, hostId, placement, status, name: key, position: ranks.get(key)! }));
    const render = (items: DirectoryRow[]) => sidebarSections(projects, items, prefs).map(section => section.rows.map(w => w.key));
    assert.deepEqual(render(cold), render(entries));
  }
});

test("project and status groups list every matching workspace, including long pinned groups", () => {
  const done = Array.from({ length: 14 }, (_, i) => row(i));
  const pinned = Array.from({ length: 24 }, (_, i) => row(i + done.length, { pinned: day(i + 1) }));
  const input = [...done, ...pinned, row(99, { background: true })];
  const newestFirst = (rows: DirectoryRow[]) => rows.map(r => r.key).reverse();
  for (const grouping of ["project", "status"] as const) {
    const groups = sidebarSections(projects, input, { ...defaultDisplay, grouping });
    assert.deepEqual(groups.find(g => g.kind === "pinned")?.rows.map(r => r.key), newestFirst(pinned));
    const regular = groups.find(g => g.kind === grouping && g.rows.length);
    assert.deepEqual(regular?.rows.map(r => r.key), newestFirst(done));
  }
});

test("saved display preferences are independent of style and time describes the status transition", () => {
  assert.deepEqual(displaySchema.parse({ grouping: "status" }), { ...defaultDisplay, grouping: "status" });
  const now = Date.parse(day(10));
  assert.equal(formatRowTime(new Date(now - 3600000).toISOString(), now), "1h");
  assert.equal(formatRowTime(day(1), now), "Nov 1");
  assert.equal(formatRowTime(null, now), null);
});
