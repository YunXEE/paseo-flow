import type { PowerState, AsusSensors } from "../../shared/monitor";

export interface RawPower { acLineStatus: number; batteryFlag: number; percent: number }
export interface RawAsus { cpuTemperatureRaw: number; cpuFanRaw: number; gpuFanRaw: number }
export function normalizePower(raw: RawPower | null | undefined): PowerState {
  if (!raw) return { acConnected: null, hasBattery: null, charging: null, percent: null };
  const knownFlag = Number.isInteger(raw.batteryFlag) && raw.batteryFlag >= 0 && raw.batteryFlag < 255;
  const hasBattery = knownFlag ? (raw.batteryFlag & 128) === 0 : null;
  return {
    acConnected: raw.acLineStatus === 1 ? true : raw.acLineStatus === 0 ? false : null,
    hasBattery,
    charging: hasBattery === true ? (raw.batteryFlag & 8) !== 0 : null,
    percent: hasBattery === false || !Number.isFinite(raw.percent) || raw.percent < 0 || raw.percent > 100 ? null : raw.percent,
  };
}
export function normalizeAsus(raw: RawAsus | null | undefined): AsusSensors {
  const value = (raw: number | undefined) => raw !== undefined && Number.isInteger(raw) && raw >= 0 && (raw & 0x10000) !== 0 ? raw & 0xFFFF : null;
  const temperature = value(raw?.cpuTemperatureRaw);
  const fan = (raw: number | undefined) => { const v = value(raw); return v !== null && v <= 120 ? v * 100 : null; };
  return { cpuTemperature: temperature !== null && temperature > 0 && temperature < 125 ? temperature : null,
    cpuFanRpm: fan(raw?.cpuFanRaw), gpuFanRpm: fan(raw?.gpuFanRaw) };
}
