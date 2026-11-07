import assert from "node:assert/strict";
import { test } from "node:test";
import { AsyncCache } from "./cache";

test("concurrent views share one scan; force refresh runs once and errors do not poison the cache", async () => {
  const cache = new AsyncCache<number>(5000), calls = { count: 0 };
  const load = async () => { calls.count++; await new Promise((r) => setTimeout(r, 5)); return calls.count; };
  assert.deepEqual(await Promise.all([cache.get("repo", load), cache.get("repo", load), cache.get("repo", load, true)]), [1, 1, 1]);
  assert.equal(await cache.get("repo", load), 1); assert.equal(calls.count, 1);
  assert.equal(await cache.get("repo", load, true), 2);
  await assert.rejects(cache.get("bad", async () => { throw new Error("scan failed"); }));
  assert.equal(await cache.get("bad", async () => 9), 9);
});
