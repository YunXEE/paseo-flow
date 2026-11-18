import assert from "node:assert/strict";
import test from "node:test";
import { identifyProcess, ProcessTracker, type RawProcess } from "./processes";
import { networkRates, parseNvidia } from "./collector";

const proc = (pid: number, name: string, overrides: Partial<RawProcess> = {}): RawProcess => ({
  pid, name, parentPid: 0, command: "", path: "", started: "2026-11-04T00:00:00Z", cpuTime: 0, memoryBytes: 1024, ...overrides,
});
test("recognizes real agent launchers without matching prompt words", () => {
  assert.equal(identifyProcess(proc(1, "codex.exe"))?.id, "codex");
  assert.equal(identifyProcess(proc(1, "node.exe", { command: 'node C:\\pi\\node_modules\\@mariozechner\\pi-coding-agent\\dist\\cli.js' }))?.id, "pi");
  assert.equal(identifyProcess(proc(1, "node.exe", { command: 'node app.js --prompt codex' })), null);
  assert.equal(identifyProcess(proc(1, "dotnet.exe", { command: 'dotnet build MyApp' })), null);
  assert.equal(identifyProcess(proc(1, "powershell.exe", { command: 'Write-Output Codex' })), null);
});
test("owns each process once, preserving explicit app identity under an agent", () => {
  const tracker = new ProcessTracker();
  const groups = tracker.sample([proc(1, "Paseo.exe"), proc(2, "codex.exe", { parentPid: 1 }),
    proc(3, "node.exe", { parentPid: 2 }), proc(4, "Unity.exe", { parentPid: 2 }),
    proc(5, "compiler.exe", { parentPid: 4 }), proc(6, "rider64.exe"),
    proc(7, "dotnet.exe", { parentPid: 6 })], 1000, 8);
  assert.deepEqual(groups.find((g) => g.id === "codex")?.processes.map((p) => p.pid), [2, 3]);
  assert.deepEqual(groups.find((g) => g.id === "unity")?.processes.map((p) => p.pid), [4, 5]);
  assert.deepEqual(groups.find((g) => g.id === "rider")?.processes.map((p) => p.pid), [6, 7]);
  assert.equal(groups.flatMap((g) => g.processes).length, 7);
  assert.equal(groups.find((g) => g.id === "paseo")?.memoryBytes, 1024);
});
test("computes interval CPU against all cores and treats new/reused PIDs as uninitialized", () => {
  const tracker = new ProcessTracker();
  assert.equal(tracker.sample([proc(1, "Unity.exe")], 1000, 8)[0].cpu, null);
  assert.equal(tracker.sample([proc(1, "Unity.exe", { cpuTime: 20_000_000 })], 3000, 8)[0].cpu, 12.5);
  assert.equal(tracker.sample([proc(1, "Unity.exe", { cpuTime: 40_000_000, started: "new" })], 5000, 8)[0].cpu, null);
  assert.equal(tracker.sample([proc(1, "Unity.exe", { cpuTime: 1, started: "new" })], 7000, 8)[0].cpu, null);
  tracker.reset();
  assert.equal(tracker.sample([proc(1, "Unity.exe")], 9000, 8)[0].cpu, null);
});
test("ancestor cycles do not hang the sampler", () => {
  assert.deepEqual(new ProcessTracker().sample([proc(1, "node.exe", { parentPid: 2 }), proc(2, "node.exe", { parentPid: 1 })], 1000, 8), []);
});
test("network cold start and counter resets show unavailable instead of fabricated rates", () => {
  const current = { id: "one", name: "Ethernet", received: 1000, sent: 2000 };
  assert.deepEqual(networkRates(undefined, current, 2), { name: "Ethernet", rx: null, tx: null });
  assert.deepEqual(networkRates({ ...current, received: 500, sent: 1000 }, current, 2), { name: "Ethernet", rx: 250, tx: 500 });
  assert.equal(networkRates({ ...current, received: 1500 }, current, 2).rx, null);
});
test("GPU unavailable values remain null and MiB become bytes", () => {
  const [gpu] = parseNvidia("NVIDIA RTX, 12, 100, 8192, 48\r\n");
  assert.equal(gpu.utilization, 12); assert.equal(gpu.usedBytes, 100 * 1024 * 1024);
  assert.equal(parseNvidia("GPU, [N/A], [Not Supported], 8192, [N/A]")[0].temperature, null);
  assert.deepEqual(parseNvidia(""), []);
});
