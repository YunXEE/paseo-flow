import { spawn, execFile, type ChildProcess } from "node:child_process";
import { cpus, freemem, totalmem, hostname, platform } from "node:os";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { performance } from "node:perf_hooks";
import type { GpuInfo, HostSnapshot } from "../../shared/monitor";
import { SnapshotSchema } from "../../shared/monitor";
import { ProcessTracker, type RawProcess } from "./processes";
import { WINDOWS_SCRIPT } from "./windows-script";
import { normalizePower, normalizeAsus, type RawPower, type RawAsus } from "./status";

interface NetworkRaw { id: string; name: string; received: number; sent: number }
interface Packet {
  at: number; processes: RawProcess[]; networks: NetworkRaw[];
  disks: HostSnapshot["disks"]; gpuNames: string[]; power?: RawPower | null; asus?: RawAsus | null; collectionMs: number; error?: string;
}
function cpuTimes() {
  return cpus().reduce((a, c) => ({ idle: a.idle + c.times.idle,
    total: a.total + Object.values(c.times).reduce((sum, x) => sum + x, 0) }), { idle: 0, total: 0 });
}
export function networkRates(previous: NetworkRaw | undefined, current: NetworkRaw, elapsed: number) {
  const rate = (next: number, before: number | undefined) => before !== undefined && elapsed > 0 && next >= before ? (next - before) / elapsed : null;
  return { name: current.name, rx: rate(current.received, previous?.received), tx: rate(current.sent, previous?.sent) };
}
export function parseNvidia(stdout: string): GpuInfo[] {
  const number = (s: string | undefined) => s && Number.isFinite(Number(s)) && Number(s) >= 0 ? Number(s) : null;
  return stdout.trim().split(/\r?\n/).filter(Boolean).flatMap((line) => {
    const cells = line.split(",").map((s) => s.trim());
    if (cells.length !== 5) return [];
    const used = number(cells[2]), total = number(cells[3]);
    return [{ name: cells[0], utilization: number(cells[1]), usedBytes: used === null ? null : used * 1024 * 1024,
      totalBytes: total === null ? null : total * 1024 * 1024, temperature: number(cells[4]) }];
  });
}

export class WindowsCollector {
  private child: ChildProcess | null = null;
  private tracker = new ProcessTracker();
  private lastCpu = cpuTimes();
  private network = new Map<string, NetworkRaw>();
  private previousAt = 0;
  private previousMonotonic = 0;
  private history: HostSnapshot["history"] = [];
  private snapshot: HostSnapshot | null = null;
  private error: string | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private waiters = new Set<{ resolve: (v: HostSnapshot) => void; reject: (e: Error) => void }>();
  private gpus: GpuInfo[] = [];
  private gpuAt = 0;
  private gpuBusy = false;
  private gpuChild: ChildProcess | null = null;
  private generation = 0;

  async read(): Promise<HostSnapshot> {
    if (platform() !== "win32") throw new Error("当前采集器支持 Windows；Mac 采集器尚未接入。");
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), 20_000);
    this.idle.unref();
    this.start();
    if (this.snapshot && Date.now() - this.snapshot.sampledAt < 10_000) return this.snapshot;
    if (this.error) throw new Error(this.error);
    return new Promise((resolve, reject) => {
      const waiter = { resolve: (sample: HostSnapshot) => { clearTimeout(timeout); this.waiters.delete(waiter); resolve(sample); },
        reject: (error: Error) => { clearTimeout(timeout); this.waiters.delete(waiter); reject(error); } };
      const timeout = setTimeout(() => waiter.reject(new Error("Windows 采样超时，请检查 WMI 是否可用。")), 15_000);
      this.waiters.add(waiter);
    });
  }

  private start() {
    if (this.child) return;
    this.error = null;
    this.tracker.reset(); this.network.clear(); this.previousAt = 0; this.previousMonotonic = 0;
    this.lastCpu = cpuTimes();
    const executable = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = spawn(executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64")],
      { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    const generation = ++this.generation;
    const lines = createInterface({ input: child.stdout! });
    lines.on("line", (line) => {
      if (this.child !== child) return;
      try {
        const packet = JSON.parse(line.replace(/^\uFEFF/, "")) as Packet;
        if (packet.error) { this.fail(packet.error); return; }
        this.accept(packet);
        void this.updateGpu(generation);
      } catch { this.fail("Windows 采样数据无法解析，请查看插件日志。"); }
    });
    // Raw stderr can contain local command text. Do not forward it to logs or remote clients.
    child.stderr!.resume();
    child.once("error", () => { if (this.child === child) { this.child = null; this.fail("无法启动 Windows 采集进程。"); } });
    child.once("exit", () => { lines.close(); if (this.child === child) { this.child = null; this.fail("Windows 采集进程已退出，下一次刷新会重试。"); } });
  }

  private accept(packet: Packet) {
    const at = Date.now(), monotonic = performance.now();
    const elapsed = this.previousMonotonic ? (monotonic - this.previousMonotonic) / 1000 : 0;
    const times = cpuTimes(), delta = times.total - this.lastCpu.total;
    const cpu = this.previousAt && delta > 0 ? Math.max(0, Math.min(100, (1 - (times.idle - this.lastCpu.idle) / delta) * 100)) : null;
    const memoryTotal = totalmem(), memoryUsed = Math.max(0, memoryTotal - freemem());
    const groups = this.tracker.sample(packet.processes, monotonic, cpus().length);
    const networks = packet.networks.map((nic) => networkRates(this.network.get(nic.id), nic, elapsed));
    this.network = new Map(packet.networks.map((nic) => [nic.id, nic]));
    this.lastCpu = times; this.previousAt = at; this.previousMonotonic = monotonic;
    this.history.push({ at, cpu, memory: memoryUsed / memoryTotal * 100 });
    this.history = this.history.filter((p) => at - p.at <= 10 * 60_000).slice(-300);
    const freshGpu = at - this.gpuAt < 12_000 ? this.gpus : [];
    const gpus = packet.gpuNames.map((name) => freshGpu.find((gpu) => gpu.name === name) ??
      { name, utilization: null, usedBytes: null, totalBytes: null, temperature: null });
    for (const gpu of freshGpu) if (!gpus.some((row) => row.name === gpu.name)) gpus.push(gpu);
    const sensors = normalizeAsus(packet.asus);
    const warnings = ["进程 CPU 按整机容量归一化；内存为工作集加总，可能包含共享页。",
      "CPU 温度和双风扇来自 ASUS 固件；GPU 读数来自 NVIDIA 驱动；每进程 GPU 暂无采集。"];
    if (sensors.cpuTemperature === null && sensors.cpuFanRpm === null && sensors.gpuFanRpm === null) warnings.push("ASUS 温度与风扇接口不可用，显示 —。");
    if (!packet.processes.length) throw new Error("Empty process inventory");
    if (gpus.some((gpu) => gpu.utilization === null)) warnings.push("部分 GPU 未提供实时指标，显示 —。");
    this.snapshot = SnapshotSchema.parse({ hostId: hostname(), hostname: hostname(), platform: "win32", cpuModel: cpus()[0]?.model ?? "CPU",
      logicalCores: cpus().length, sampledAt: at, cpu, memoryUsed, memoryTotal, power: normalizePower(packet.power), sensors,
      processCount: packet.processes.length, groups, networks, disks: packet.disks, gpus, warnings,
      history: this.history, collectionMs: packet.collectionMs });
    this.error = null;
    for (const waiter of [...this.waiters]) waiter.resolve(this.snapshot);
  }

  private async updateGpu(generation: number) {
    if (this.gpuBusy || Date.now() - this.gpuAt < 4_000) return;
    this.gpuBusy = true;
    const candidates = [join(process.env.SystemRoot || "C:\\Windows", "System32", "nvidia-smi.exe"),
      join(process.env.ProgramFiles || "C:\\Program Files", "NVIDIA Corporation", "NVSMI", "nvidia-smi.exe")];
    const command = candidates.find(existsSync) ?? "nvidia-smi.exe";
    await new Promise<void>((resolve) => {
      this.gpuChild = execFile(command, ["--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits"],
        { windowsHide: true, timeout: 3_000, maxBuffer: 64 * 1024 }, (error, stdout) => {
          if (generation === this.generation) {
            this.gpus = error ? [] : parseNvidia(stdout); this.gpuAt = Date.now();
          }
          this.gpuChild = null; this.gpuBusy = false; resolve();
        });
    });
  }

  private fail(message: string) {
    this.error = message;
    for (const waiter of [...this.waiters]) waiter.reject(new Error(message));
  }
  stop() {
    this.generation++;
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const child = this.child; this.child = null; child?.kill();
    this.gpuChild?.kill(); this.gpuChild = null;
    this.snapshot = null;
    this.fail("采样已停止。");
  }
}
