import assert from "node:assert/strict";
import test from "node:test";
import { normalizePower, normalizeAsus } from "./status";

test("AC power at the charge cap is not reported as charging", () => {
  assert.deepEqual(normalizePower({ acLineStatus: 1, batteryFlag: 1, percent: 80 }),
    { acConnected: true, hasBattery: true, charging: false, percent: 80 });
});
test("charging is a battery flag, independent of AC state", () => {
  assert.equal(normalizePower({ acLineStatus: 1, batteryFlag: 9, percent: 43 }).charging, true);
  assert.deepEqual(normalizePower({ acLineStatus: 0, batteryFlag: 4, percent: 0 }),
    { acConnected: false, hasBattery: true, charging: false, percent: 0 });
});
test("unknown power and absent batteries never become zero percent", () => {
  assert.deepEqual(normalizePower({ acLineStatus: 255, batteryFlag: 255, percent: 255 }),
    { acConnected: null, hasBattery: null, charging: null, percent: null });
  assert.deepEqual(normalizePower({ acLineStatus: 1, batteryFlag: 128, percent: 0 }),
    { acConnected: true, hasBattery: false, charging: null, percent: null });
  assert.equal(normalizePower(null).percent, null);
  assert.equal(normalizePower({ acLineStatus: 0, batteryFlag: 1, percent: -1 }).percent, null);
});
test("ASUS sensor values require the supported bit and retain a stopped fan", () => {
  assert.deepEqual(normalizeAsus({ cpuTemperatureRaw: 65536 + 74, cpuFanRaw: 65536 + 48, gpuFanRaw: 65536 + 49 }),
    { cpuTemperature: 74, cpuFanRpm: 4800, gpuFanRpm: 4900 });
  assert.deepEqual(normalizeAsus({ cpuTemperatureRaw: 65536, cpuFanRaw: 65536, gpuFanRaw: 65536 + 130 }),
    { cpuTemperature: null, cpuFanRpm: 0, gpuFanRpm: null });
  assert.deepEqual(normalizeAsus({ cpuTemperatureRaw: 0, cpuFanRaw: 48, gpuFanRaw: 0xFFFFFFFE }),
    { cpuTemperature: null, cpuFanRpm: null, gpuFanRpm: null });
  assert.equal(normalizeAsus(null).cpuTemperature, null);
});
