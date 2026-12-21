import assert from "node:assert/strict";
import { basename } from "node:path";
import test from "node:test";
import { smokeHost } from "./smoke-host";

test("0.22 local smoke uses owner IPC without reading credentials or retrying the listener", async () => {
  for (const ownerEndpoint of ["/tmp/example.sock", String.raw`\\.\pipe\paseo-test`]) {
    const read = async (path: string) => {
      assert.equal(basename(path),"paseo.pid");
      return JSON.stringify({ownerEndpoint,listen:"127.0.0.1:6767"});
    };
    assert.deepEqual(await smokeHost({PASEO_PASSWORD:"unused"},read), {host:ownerEndpoint,auth:{}});
  }
});

test("0.21 compatibility uses the local credential only for an implicit local listener", async () => {
  const read = async (path:string) => basename(path) === "paseo.pid" ? '{"listen":"127.0.0.1:6767"}' : "fixture\n";
  assert.deepEqual(await smokeHost({},read), {host:"127.0.0.1:6767",auth:{legacyLocalCredential:"fixture"}});
  const host = "wss://example.org/ws";
  assert.deepEqual(await smokeHost({PASEO_URL:host},async () => assert.fail()), {host,auth:{}});
  await assert.rejects(smokeHost({},async () => JSON.stringify({listen:host})), /本机/);
  await assert.rejects(smokeHost({},async () => JSON.stringify({ownerEndpoint:host,listen:"127.0.0.1:6767"})), /本机/);
});
