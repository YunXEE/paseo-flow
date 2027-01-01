import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathsOverlap, type Claim, type Run } from "../shared/flow";
import { activeDeclaration, arbitrate, checkDeclaredPaths, claimNotice, heldPaths, lfsFilesUnder, repositoryKey, uncommittedPaths } from "./flow-claims";

type Declared = { node: string; paths: [string, string][]; repo?: string; phase?: "running" | "waiting" | "blocked" | "done"; visit?: number };
function run(id: string, declared: Declared[], name = id): Run {
  return {
    id, graph: { name, nodes: declared.map(entry => ({ id: entry.node, name: entry.node.toUpperCase(), kind: "agent" })) },
    states: Object.fromEntries(declared.map(entry => [entry.node, {
      visit: entry.visit ?? 1, phase: entry.phase ?? "running", archived: false,
      declaration: { visit: 1, repo: entry.repo ?? "remote:example.com/game", paths: entry.paths.map(([path, at]) => ({ path, at })) },
    }])),
  } as unknown as Run;
}
const minute = 60_000, hour = 60 * minute;
const status = (claims: Claim[] | undefined) => (claims ?? []).map(claim => [claim.node, claim.path, claim.status, claim.position ?? 0]);

test("占用先声明先得：重叠路径排队，自己不挡自己，.meta 与目录算重叠，不同仓库互不影响", () => {
  assert.ok(pathsOverlap("Assets/Player", "Assets/Player/Move.cs"));
  assert.ok(pathsOverlap("Assets/Player.prefab", "Assets/Player.prefab.meta"));
  assert.ok(!pathsOverlap("Assets/Player", "Assets/PlayerUI"));
  const first = run("r1", [
    { node: "a", paths: [["Assets/Player", "2026-01-01T00:00:00.000Z"], ["Assets/Player/Move.cs", "2026-01-01T00:00:05.000Z"]] },
    { node: "c", paths: [["Assets/Player/Jump.cs", "2026-01-01T00:00:03.000Z"]], repo: "remote:example.com/other" },
  ]);
  const second = run("r2", [
    { node: "b", paths: [["Assets/Player/Move.cs", "2026-01-01T00:00:01.000Z"], ["Docs", "2026-01-01T00:00:01.000Z"]] },
    { node: "d", paths: [["Assets/Player.meta", "2026-01-01T00:00:02.000Z"]] },
  ]);
  const table = arbitrate([first, second], Date.parse("2026-01-01T00:01:00.000Z"), () => hour);
  assert.deepEqual(status(table.get("r1")), [["a", "Assets/Player", "held", 0], ["c", "Assets/Player/Jump.cs", "held", 0], ["a", "Assets/Player/Move.cs", "held", 0]]);
  assert.deepEqual(status(table.get("r2")), [["b", "Assets/Player/Move.cs", "queued", 1], ["b", "Docs", "held", 0], ["d", "Assets/Player.meta", "queued", 1]]);
  const queued = table.get("r2")!.find(claim => claim.node === "d")!;
  assert.deepEqual(queued.holder, { run: "r1", node: "a", name: "r1 / A" });
  // A name on two canvas lines is named by its first line.
  first.graph.nodes[0]!.name = "第一关 · 事件\n入座、起飞";
  const named = arbitrate([first, second], Date.parse("2026-01-01T00:01:00.000Z"), () => hour);
  assert.equal(named.get("r2")!.find(claim => claim.node === "d")!.holder!.name, "r1 / 第一关 · 事件");
});

test("有人排队时持有超过上限就释放给下一个；释放保持，等待从排队起算，没人排队不限时", () => {
  const holder = run("r1", [{ node: "a", paths: [["Assets", "2026-01-01T00:00:00.000Z"]] }]);
  const alone = arbitrate([holder], Date.parse("2026-01-01T00:00:00.000Z"), () => hour);
  holder.claims = alone.get("r1");
  // Alone it holds for days.
  assert.deepEqual(status(arbitrate([holder], Date.parse("2026-01-09T00:00:00.000Z"), () => hour).get("r1")), [["a", "Assets", "held", 0]]);
  const waiter = run("r2", [{ node: "b", paths: [["Assets/Map.unity", "2026-01-09T00:00:00.000Z"]] }]);
  let now = Date.parse("2026-01-09T00:00:00.000Z");
  let table = arbitrate([holder, waiter], now, () => hour);
  holder.claims = table.get("r1"); waiter.claims = table.get("r2");
  assert.deepEqual(status(waiter.claims), [["b", "Assets/Map.unity", "queued", 1]]);
  now += hour - 1;
  table = arbitrate([holder, waiter], now, () => hour);
  assert.equal(table.get("r1")![0].status, "held");
  now += 1;
  table = arbitrate([holder, waiter], now, () => hour);
  holder.claims = table.get("r1"); waiter.claims = table.get("r2");
  assert.deepEqual([status(holder.claims), status(waiter.claims)], [[["a", "Assets", "revoked", 0]], [["b", "Assets/Map.unity", "held", 0]]]);
  assert.equal(waiter.claims![0].since, new Date(now).toISOString());
  table = arbitrate([holder, waiter], now + hour, () => hour);
  assert.equal(table.get("r1")![0].status, "revoked");
  assert.deepEqual(heldPaths(waiter, "b", 1), ["Assets/Map.unity"]);
  assert.deepEqual(heldPaths(holder, "a", 1), []);
});

test("交付、换轮和归档的节点不再占用；通知只讲变化", () => {
  const done = run("r1", [{ node: "a", paths: [["Assets", "2026-01-01T00:00:00.000Z"]], phase: "done" }]);
  const stale = run("r2", [{ node: "b", paths: [["Assets", "2026-01-01T00:00:00.000Z"]], visit: 2 }]);
  assert.equal(activeDeclaration(done, "a"), undefined);
  assert.equal(activeDeclaration(stale, "b"), undefined);
  const holder = run("r3", [{ node: "c", paths: [["Assets", "2026-01-01T00:00:00.000Z"]] }]);
  const waiter = run("r3", [{ node: "d", paths: [["Assets/A.cs", "2026-01-01T00:00:01.000Z"]] }]);
  const both = { ...holder, graph: { ...holder.graph, nodes: [...holder.graph.nodes, ...waiter.graph.nodes] }, states: { ...holder.states, ...waiter.states } } as Run;
  both.claims = arbitrate([done, stale, both], Date.parse("2026-01-01T00:01:00.000Z"), () => hour).get("r3");
  const first = claimNotice(both, "d");
  assert.match(first.text, /「Assets\/A\.cs」在排队，排在「C」之后，第 1 位/);
  both.states.d.claimNotice = first.signature;
  assert.equal(claimNotice(both, "d").text, "");
  both.claims = both.claims!.map(claim => claim.node === "d" ? { ...claim, status: "held", holder: undefined, position: undefined } : claim);
  assert.match(claimNotice(both, "d").text, /轮到本节点了/);
});

test("声明须在允许改动的路径之内", () => {
  assert.doesNotThrow(() => checkDeclaredPaths(["Assets/Player/Move.cs"], null));
  assert.doesNotThrow(() => checkDeclaredPaths(["Assets/Player/Move.cs", "Assets/Player.meta"], ["Assets/Player"]));
  assert.throws(() => checkDeclaredPaths(["Docs/a.md"], ["Assets/Player"]), /允许改动的路径/);
});

test("仓库按 origin 在各主机同名；没有 origin 时按本机 Git 目录；未提交与 LFS 文件按声明路径读取", async () => {
  const root = await mkdtemp(join(tmpdir(), "flow-claims-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "filter.lfs.process=", "-c", "filter.lfs.clean=", "-c", "filter.lfs.required=false", ...args], { encoding: "utf8" });
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "flow@example.invalid"); git("config", "user.name", "Flow"); git("config", "core.autocrlf", "false");
    assert.match(await repositoryKey(root, "host-a"), /^local:host-a:/);
    git("remote", "add", "origin", "git@github.com:Example/Game.git");
    const ssh = await repositoryKey(root, "host-a");
    git("remote", "set-url", "origin", "https://user@github.com/example/game");
    assert.equal(await repositoryKey(root, "host-b"), ssh);
    assert.equal(ssh, "remote:github.com/example/game");
    await mkdir(join(root, "Assets"));
    await writeFile(join(root, ".gitattributes"), "*.png filter=lfs diff=lfs merge=lfs -text\n");
    await writeFile(join(root, "Assets", "a.png"), "version https://git-lfs.github.com/spec/v1\noid sha256:" + "a".repeat(64) + "\nsize 2048\n");
    await writeFile(join(root, "Assets", "b.cs"), "class B {}\n");
    await writeFile(join(root, "README.md"), "readme\n");
    git("add", "."); git("commit", "-q", "-m", "init");
    assert.deepEqual(await lfsFilesUnder(root, ["Assets"]), ["Assets/a.png"]);
    assert.deepEqual(await uncommittedPaths(root, ["Assets"]), []);
    await writeFile(join(root, "Assets", "b.cs"), "class B { int x; }\n");
    await writeFile(join(root, "Assets", "c.cs"), "class C {}\n");
    await writeFile(join(root, "README.md"), "changed\n");
    assert.deepEqual((await uncommittedPaths(root, ["Assets"])).sort(), ["Assets/b.cs", "Assets/c.cs"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("声明、排队、交付检查与释放走完整个运行时", async t => {
  const { FlowRuntime } = await import("./flow-runtime");
  const { FlowStore } = await import("./flow-store");
  const { makeRun } = await import("./flow-engine");
  const { defaultFlowOptions } = await import("../shared/flow-settings");
  const dir = await mkdtemp(join(tmpdir(), "flow-claims-runtime-")), root = join(dir, "repo");
  await mkdir(join(root, "Assets"), { recursive: true }); await mkdir(join(root, "Docs"));
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main"); git("config", "user.email", "flow@example.invalid"); git("config", "user.name", "Flow"); git("config", "core.autocrlf", "false");
  await writeFile(join(root, "Assets", "A.cs"), "a\n"); await writeFile(join(root, "Assets", "B.cs"), "b\n"); await writeFile(join(root, "Docs", "x.md"), "x\n");
  git("add", "."); git("commit", "-q", "-m", "init");
  const commit = async (path: string, text: string) => { await writeFile(join(root, path), text); git("add", path); git("commit", "-q", "-m", path); return git("rev-parse", "HEAD"); };
  const sent: { id: string; text: string }[] = [];
  const api = {
    hosts: { list: async () => ({ self: { serverId: "laptop" }, hosts: [] }) },
    agents: { ref: (id: string) => ({ refresh: async () => ({ agent: { id, status: "idle", archivedAt: null, labels: {} } }),
      send: async (text: string) => { sent.push({ id, text }); }, timeline: { append: async () => ({}) }, archive: async () => ({ archivedAt: "now" }) }) },
    workspaces: { ref: () => ({ directory: root, refresh: async () => ({ id: "ws" }) }) },
  } as unknown as import("./paseo-types").PaseoApi;
  const node = (id: string) => ({ id, name: id.toUpperCase(), kind: "agent" as const, workspaceId: "ws", profileId: "", prompt: id, skill: "", join: "any" as const, next: [], x: 0, y: 0 });
  const run = makeRun({ id: "d", name: "占用", project: "p", entries: ["a", "b"], nodes: [node("a"), node("b")], revision: 1 } as never, "key");
  const store = new FlowStore(join(dir, "state.json"));
  store.change(db => db.runs.push(run));
  const runtime = new FlowRuntime(store, 0);
  t.after(async () => { runtime.dispose(); await rm(dir, { recursive: true, force: true }); });
  runtime.useOptions(() => ({ ...defaultFlowOptions, claims: true, reviewMinutes: 30 }));
  runtime.attach(api);
  await runtime.tick();
  const a = run.states.a.agentId!, b = run.states.b.agentId!;
  assert(sent.some(message => message.id === a && message.text.includes("flow_declare(visit=1")));
  assert.match(await runtime.declare(a, 1, ["Assets/"]), /「Assets」已占用/);
  assert.match(await runtime.declare(b, 1, ["Assets/B.cs"]), /「Assets\/B\.cs」在排队，排在「A」之后，第 1 位/);
  await assert.rejects(runtime.declare(b, 1, ["../x"]), /相对路径/);
  const early = await commit("Assets/B.cs", "b2\n");
  await assert.rejects(runtime.report(b, 1, "B", false, [early]), /还没轮到本节点/);
  await writeFile(join(root, "Assets", "A.cs"), "dirty\n");
  await assert.rejects(runtime.report(a, 1, "A", false, []), /还有没提交的改动：Assets\/A\.cs/);
  git("checkout", "--", "Assets/A.cs");
  const outside = await commit("Docs/x.md", "x2\n");
  await assert.rejects(runtime.report(a, 1, "A", false, [outside]), /改动了本节点占用的路径以外/);
  const inside = await commit("Assets/A.cs", "a2\n");
  assert.equal(await runtime.report(a, 1, "A", false, [inside]), "pending");
  assert.equal(runtime.store.run(run.id).states.a.declaration, undefined);
  await runtime.tick();
  assert.deepEqual(runtime.store.run(run.id).claims?.map(claim => [claim.node, claim.status]), [["b", "held"]]);
  assert(sent.some(message => message.id === b && message.text.includes("「Assets/B.cs」轮到本节点了")));
  assert.equal(await runtime.report(b, 1, "B", false, [early]), "pending");
  await runtime.tick();
  assert.equal(runtime.store.run(run.id).claims, undefined);
});
