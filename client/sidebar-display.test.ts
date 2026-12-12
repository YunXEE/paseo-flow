import assert from "node:assert/strict";
import { test } from "node:test";
import { displaySchema, defaultDisplay, formatRowTime, projectCatalog } from "./sidebar-display";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { hostRpcSources } from "./host-rpc";
import { hostForeground } from "./host-appearance";

const placements = [
  { key: "win/u", hostId: "win", name: "Umbra", identity: "remote:u" },
  { key: "mac/u", hostId: "mac", name: "Umbra", identity: "remote:u" },
  { key: "win/e", hostId: "win", name: "Empty" },
];
const projects = projectCatalog(placements);
const day = (n: number) => new Date(2026, 10, n).toISOString();
test("host badges follow the configured identity in each theme and use muted text for unset or unknown colors", () => {
  assert.equal(hostForeground({color:"pink"}, true, "muted"), "#d87da3");
  assert.equal(hostForeground({color:"pink"}, false, "muted"), "#974168");
  assert.equal(hostForeground({color:"blue"}, true, "muted"), "#7ba1d5");
  for (const color of [undefined, "none", "future-color", "constructor"]) {
    assert.equal(hostForeground({color}, true, "muted"), "muted");
  }
});
test("real project placements merge across hosts, keep empty projects, and disambiguate two checkouts on one host", () => {
  assert.deepEqual(projects.map(p => [p.name, p.placements.length]), [["Empty", 1], ["Umbra", 2]]);
  const sameName = projectCatalog([...placements, { ...placements[0], key: "win/u2" }]);
  assert.equal(new Set(sameName.map(p => p.key)).size, 4);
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
  const now = Date.parse(day(10));
  assert.equal(formatRowTime(new Date(now - 3600000).toISOString(), now), "1h");
  assert.equal(formatRowTime(day(1), now), "Nov 1");
  assert.equal(formatRowTime(null, now), null);
});
