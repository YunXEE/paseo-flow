import assert from "node:assert/strict";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout } from "node:timers/promises";
import { join } from "node:path";
import { WindowsCollector } from "./collector";

async function helpers(): Promise<number[]> {
  const script = `Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${process.pid}' | Where-Object { $_.Name -eq 'powershell.exe' -and $_.ProcessId -ne $PID } | Select-Object -ExpandProperty ProcessId`;
  const { stdout } = await promisify(execFile)(join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true, timeout: 5000 });
  return stdout.trim().split(/\s+/).filter(Boolean).map(Number);
}

test("Windows viewers share one helper; idle expiry and teardown release it", { skip: process.platform !== "win32", timeout: 40_000 }, async () => {
  const collector = new WindowsCollector();
  try {
    const [a, b] = await Promise.all([collector.read(), collector.read()]);
    assert.equal(a, b);
    const started = await helpers();
    assert.equal(started.length, 1, "two viewers must share one PowerShell process");
    await setTimeout(21_000);
    assert.deepEqual(await helpers(), [], "idle viewer cleanup must stop sampling");
    const resumed = await collector.read();
    assert.equal(resumed.cpu, null, "resume must establish a new CPU baseline");
    const restarted = await helpers();
    assert.equal(restarted.length, 1);
    assert.notEqual(started[0], restarted[0]);
    collector.stop();
    await setTimeout(500);
    assert.deepEqual(await helpers(), [], "plugin teardown must stop its helper");
  } finally { collector.stop(); }
});
