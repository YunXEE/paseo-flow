import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { adaptAgentComposerPill, installAgentComposerDiffStyle, readyAgentDiffMarker } from "./web";
import { agentPillLabel, agentPillTokens, sidebarChangeCounts } from "./pill-model";
import { observePillTargets } from "./pill-targets";
import { gitPillTargets } from "./pill-eligibility";
import { sidebarAgentInput } from "./sidebar-agent-input";
import type { Snapshot } from "../shared/changes";

const stats = (added: number, deleted: number, binary: number, commits: number): Pick<Snapshot, "summaries" | "unpushedCount"> => {
  const empty = { files: 0, changed: 0, added: 0, deleted: 0, addedFiles: 0, deletedFiles: 0, editedFiles: 0, beforeBytes: 0, afterBytes: 0, measuredFiles: 0 };
  return { summaries: [{ ...empty, category: "code", added, deleted }, { ...empty, category: "binary", changed: binary }], unpushedCount: commits };
};
test("会话行区分文本行数和只有文件状态的新增、删除及编辑", () => {
  const data = stats(18, 3, 2, 1);
  Object.assign(data.summaries[0], { changed: 1, editedFiles: 1 });
  Object.assign(data.summaries[1], { addedFiles: 1, deletedFiles: 1 });
  assert.deepEqual(sidebarChangeCounts(data), {added:18, deleted:3, binary:2, commits:1, fileChanges:{added:1, deleted:1, edited:0}});
  Object.assign(data.summaries[0], { added: 0, deleted: 0 });
  assert.deepEqual(sidebarChangeCounts(data).fileChanges, {added:1, deleted:1, edited:1});
});
test("Agent pill shows code, optional binary and unpublished Commit count, including clean/pushed state", () => {
  assert.equal(agentPillLabel(agentPillTokens(stats(926, 17, 6, 3))), "+926 −17 B: 6 · 3 Commit");
  assert.equal(agentPillLabel(agentPillTokens(stats(0, 0, 12, 2))), "B: 12 · 2 Commit");
  assert.equal(agentPillLabel(agentPillTokens(stats(0, 0, 0, 0))), "- · 0 Commit");
  assert.equal(agentPillLabel(agentPillTokens(stats(71000, 7500, 0, 1))), "+71k −7.5k · 1 Commit");
});
test("Agent pill colors its own label and restores the original label on errors and teardown", () => {
  const value = stats(926, 17, 6, 3), tokens = agentPillTokens(value), label = agentPillLabel(tokens), marker = "categorized-agent-pill-host:agent:instance";
  const { document, window } = parseHTML(`<html><body>
    <div role="button" id="pill" style="max-width:160px;flex-shrink:1;min-height:32px;padding:4px 12px"><div><span data-testid="${marker}">±</span></div><span id="label">${label}</span><div>⌃</div></div>
  </body></html>`);
  const bridge = adaptAgentComposerPill("web", document.querySelector('[data-testid="'+marker+'"]'), { foreground: "white", foregroundMuted: "gray", statusSuccess: "green", statusDanger: "red" },
    { document, Observer: window.MutationObserver } as unknown as NonNullable<Parameters<typeof adaptAgentComposerPill>[3]>);
  bridge.update(label, tokens);
  const display = document.querySelector("[data-categorized-agent-stats]")!;
  assert.equal(display.textContent, label); assert.equal(display.parentElement?.id, "pill");
  const pill = document.getElementById("pill")!;
  assert.equal(pill.style.maxWidth, "none"); assert.equal(pill.style.width, "max-content"); assert.equal(pill.style.flexShrink, "0");
  assert.equal(pill.style.minHeight, "32px"); assert.equal(pill.style.padding, "4px 12px");
  assert.equal((display.children[0] as unknown as { style: { color: string } }).style.color, "green");
  assert.equal((display.children[1] as unknown as { style: { color: string } }).style.color, "red");
  assert.equal((display.children[2] as unknown as { style: { fontWeight: string } }).style.fontWeight, "700");
  bridge.update(null, []);
  assert.equal(document.querySelectorAll("[data-categorized-agent-stats]").length, 0);
  assert.notEqual(document.getElementById("label")?.style.display, "none");
  assert.equal(pill.style.maxWidth, "160px"); assert.equal(pill.style.flexShrink, "1"); assert.equal(pill.style.width, undefined);
  bridge.update(label, tokens);
  bridge.dispose();
  assert.equal(document.querySelectorAll("[data-categorized-agent-stats]").length, 0);
  const nativeBridge = adaptAgentComposerPill("ios", marker, { foreground: "white", foregroundMuted: "gray", statusSuccess: "green", statusDanger: "red" });
  nativeBridge.update(label, tokens); nativeBridge.dispose();
});

test("a ready stats marker replaces the Workspace diff in its own track across label updates and button remounts", () => {
  const diff = '<button data-testid="composer-diff-stat-pill">Workspace diff</button>';
  const { document } = parseHTML(`<html><head></head><body>
    <div data-testid="composer-track-scroll" id="task"><div id="marker"></div><div id="native">${diff}</div></div>
    <div data-testid="composer-track-scroll" id="other">${diff}</div>
    <div id="explorer">${diff}</div>
  </body></html>`);
  const stop = installAgentComposerDiffStyle("web", document as unknown as Parameters<typeof installAgentComposerDiffStyle>[1]);
  const rule = document.head.querySelector("style")!.textContent!;
  const selector = rule.slice(0, rule.indexOf("{")).trim();
  assert.match(rule, /display: none !important/);
  const hidden = () => Array.from(document.querySelectorAll(selector), node => node.parentElement?.id);
  assert.deepEqual(hidden(), []);
  const marker = document.getElementById("marker")!;
  marker.setAttribute("data-testid", `${readyAgentDiffMarker}host:agent:instance`);
  assert.deepEqual(hidden(), ["native"]);
  document.getElementById("native")!.innerHTML = diff;
  marker.textContent = "Refreshing label";
  assert.deepEqual(hidden(), ["native"]);
  marker.remove();
  assert.deepEqual(hidden(), []);
  stop();
  assert.equal(document.head.querySelector("style"), null);
});

test("unknown host button markup keeps its own children and styles intact",()=>{
  const {document,window}=parseHTML('<html><head></head><body><section><span data-testid="flow-marker">±</span></section></body></html>');
  const section=document.querySelector("section")!, before=section.outerHTML;
  const bridge=adaptAgentComposerPill("web",section.firstElementChild,{foreground:"white",foregroundMuted:"gray",statusSuccess:"green",statusDanger:"red"},
    {document,Observer:window.MutationObserver} as unknown as NonNullable<Parameters<typeof adaptAgentComposerPill>[3]>);
  bridge.update("0 Commit",[]);bridge.dispose();
  assert.equal(section.outerHTML,before);
});

test("普通目录不登记更改徽标，多个 Agent 共用探测，迁移和过期结果不会串会话",async()=>{
  const shown=new Set<string>(),hits:string[]=[];
  let confirmed=false,late!:(ok:boolean)=>void;
  const controller=gitPillTargets(cwd=>{hits.push(cwd);return cwd==="slow"?new Promise(resolve=>{late=resolve;}):Promise.resolve(cwd==="repo"||confirmed);},
    t=>shown.add(t.id),id=>{shown.delete(id);});
  const agent=(id:string,cwd:string)=>({id,cwd,workspaceId:"ws"});
  controller.check(agent("a","plain"));controller.check(agent("b","plain"));await new Promise(setImmediate);
  assert.equal(shown.size,0);assert.deepEqual(hits,["plain"]);
  controller.check(agent("a","slow"));controller.check(agent("a","plain"));late(true);await new Promise(setImmediate);assert(!shown.has("a"));
  controller.check(agent("a","repo"));await new Promise(setImmediate);assert(shown.has("a"));assert(!shown.has("b"));
  confirmed=true;controller.refresh();await new Promise(setImmediate);assert(shown.has("b"));
  controller.remove("a");controller.dispose();
});
type List = Parameters<typeof observePillTargets>[0];
test("shared Git directories respect per-workspace opt-in and restore the native pill after config changes", async () => {
  let configured = true;
  const shown = new Set<string>();
  const targets = gitPillTargets(async (_cwd, workspace) => configured && workspace === "a",
    t => shown.add(t.id), id => { shown.delete(id); });
  targets.check({ id:"one", workspaceId:"a", cwd:"repo" });
  targets.check({ id:"two", workspaceId:"b", cwd:"repo" });
  await new Promise(setImmediate);
  assert.deepEqual([...shown], ["one"]);
  configured = false;
  targets.refresh();
  await new Promise(setImmediate);
  assert.equal(shown.size, 0);
  targets.dispose();
});

type Page = Awaited<ReturnType<List>>;
type Observer = Parameters<Page["subscription"]["subscribe"]>[0];
test("pill directory paginates, follows Agent moves/archives/reconnects and releases owned observations", async () => {
  const observers: Observer[] = [], signals: AbortSignal[] = [], targets = new Map<string, string>(), released: number[] = [];
  let calls = 0;
  const list: List = async (options) => {
    const index = calls++; signals.push(options.signal!);
    const entries = [{ agent: { id: index ? "second" : "first", workspaceId: "workspace", archivedAt: null } }];
    return { requestId: String(index), entries, pageInfo: { hasMore: index === 0, nextCursor: index === 0 ? "page2" : null },
      subscription: { subscriptionId: String(index), ready: Promise.resolve({}), subscribe(observer: Observer) { observers.push(observer); return () => {}; }, async release() { released.push(index); } } } as unknown as Page;
  };
  const stop = observePillTargets(list, (agent) => targets.set(agent.id, agent.workspaceId!), (id) => targets.delete(id));
  await new Promise(setImmediate);
  assert.equal(calls, 2); assert.deepEqual([...targets.keys()], ["first", "second"]);
  const update = (agent: object) => observers[0].update({ type: "agent_update", payload: { kind: "upsert", agent } } as Parameters<Observer["update"]>[0]);
  update({ id: "first", workspaceId: "moved", archivedAt: null }); assert.equal(targets.get("first"), "moved");
  update({ id: "first", workspaceId: "moved", archivedAt: "now" }); assert.equal(targets.has("first"), false);
  observers[1].snapshot({ entries: [], subscriptionId: "reconnected" } as unknown as Parameters<Observer["snapshot"]>[0]);
  assert.equal(targets.has("second"), false);
  stop(); await new Promise(setImmediate);
  assert(signals.every((signal) => signal.aborted)); assert.deepEqual(released.sort(), [0, 1]);
  update({ id: "late", workspaceId: "workspace", archivedAt: null }); assert.equal(targets.has("late"), false);
});
test("cleanup during pending directory bootstrap releases the late observation without adding pills", async () => {
  let resolve!: (page: Page) => void, released = false;
  const stop = observePillTargets(() => new Promise<Page>((done) => { resolve = done; }), () => assert.fail("disposed bootstrap must not register pills"), () => {});
  stop(); resolve({ subscription: { async release() { released = true; } } } as unknown as Page);
  await new Promise(setImmediate); assert(released);
});

test("pending input can change independently of an Agent's running status and is scoped to its host", () => {
  const source = sidebarAgentInput.source(), other = sidebarAgentInput.source();
  const changes: boolean[] = [];
  const stop = sidebarAgentInput.subscribe(() => changes.push(sidebarAgentInput.has("host", "agent")));
  source.set("agent", true);
  source.attach("host");
  assert.equal(sidebarAgentInput.has("host", "agent"), true);
  assert.equal(sidebarAgentInput.has("other", "agent"), false);
  other.attach("other");
  source.set("agent", false);
  assert.equal(sidebarAgentInput.has("host", "agent"), false);
  assert.deepEqual(changes, [true, true, false]);
  stop();
  source.dispose(); other.dispose();
});
