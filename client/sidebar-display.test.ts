import assert from "node:assert/strict";
import { test } from "node:test";
import { displaySchema, defaultDisplay, formatRowTime, projectCatalog, workspaceGroups, type Placement } from "./sidebar-display";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { hostRpcSources } from "./host-rpc";

test("Paseo 0.22 keeps standalone workspaces in global and status groups without a project placement", () => {
  assert.deepEqual(workspaceGroups({indicator:"waiting", project:null}), ["waiting", "all"]);
  const project = {key:"host-a:repo"};
  assert.deepEqual(workspaceGroups({indicator:"running", project}), ["running", "project:host-a:repo", "all"]);
});

const placements = [
  { key: "win/u", hostId: "win", name: "Orbit", identity: "remote:u" },
  { key: "mac/u", hostId: "mac", name: "Orbit", identity: "remote:u" },
  { key: "win/e", hostId: "win", name: "Empty" },
];
const projects = projectCatalog(placements);
const day = (n: number) => new Date(2026, 10, n).toISOString();
test("real project placements merge across hosts, keep empty projects, and disambiguate two checkouts on one host", () => {
  assert.deepEqual(projects.map(p => [p.name, p.placements.length]), [["Empty", 1], ["Orbit", 2]]);
  const sameName = projectCatalog([...placements, { ...placements[0], key: "win/u2" }]);
  assert.equal(new Set(sameName.map(p => p.key)).size, 4);
});

test("项目图标 · 只有项目键相同且在各自主机唯一的检出能归到一起", () => {
  const east = { key: "east/a", hostId: "east", name: "Orbit", identity: "remote:orbit" };
  const west = { key: "west/b", hostId: "west", name: "Orbit", identity: "remote:orbit" };
  const members = (items: Placement[]) =>
    projectCatalog(items).map(group => group.placements.map(p => p.key).sort()).sort();

  assert.deepEqual(members([east, { ...west, name: "Alias" }]), [["east/a", "west/b"]]);
  assert.deepEqual(members([east, { ...west, identity: "remote:fork" }]), [["east/a"], ["west/b"]]);
  assert.deepEqual(members([{ ...east, identity: undefined }, { ...west, identity: undefined }]), [["east/a"], ["west/b"]]);
  assert.deepEqual(members([east, west, { ...east, key: "east/clone" }]), [["east/a"], ["east/clone"], ["west/b"]]);
});

test("independent client installations keep their own route per host; reloads replace only their own route", async () => {
  const calls: string[] = [];
  const commands = (owner: string) => ({
    rpc: (async (_contract: unknown, input: { project: string }) => { calls.push(owner + "/" + input.project); return owner; }) as PluginClientContext["rpc"],
    openScreen() {},
  });
  const changes: string[] = [], stop = hostRpcSources.subscribe(h => changes.push(h));
  const win = hostRpcSources.register("win", commands("win"));
  const firstMac = hostRpcSources.register("mac", commands("mac-1"));
  const secondMac = hostRpcSources.register("mac", commands("mac-2"));
  const call = (host: string) => hostRpcSources.get(host)!({} as never, { project: "same" } as never);
  try {
    firstMac();
    assert.equal(await call("mac"), "mac-2");
    assert.equal(await call("win"), "win");
    assert.deepEqual(calls, ["mac-2/same", "win/same"]);
    assert.deepEqual(changes, ["win", "mac", "mac"]);
    secondMac();
    assert.equal(hostRpcSources.get("mac"), undefined);
    assert(hostRpcSources.get("win"));
  } finally { firstMac(); secondMac(); win(); stop(); }
});

test("saved display preferences are independent of style and time describes the status transition", () => {
  // Preferences saved before the Flow view grouped by run keep their other choices.
  assert.deepEqual(displaySchema.parse({ grouping: "status", sort: "manual", trailing: "timestamp" }), { ...defaultDisplay, trailing: "timestamp" });
  // 「显示待归档工作区」 is its own switch, off by default; a saved 「显示后台工作区」 no longer turns it on.
  assert.deepEqual(displaySchema.parse({ background: true }), { ...defaultDisplay, background: true, archive: false });
  const now = Date.parse(day(10));
  assert.equal(formatRowTime(new Date(now - 3600000).toISOString(), now), "1h");
  assert.equal(formatRowTime(day(1), now), "Nov 1");
  assert.equal(formatRowTime(null, now), null);
});
