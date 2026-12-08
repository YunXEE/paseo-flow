import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { installAgentComposerDiffStyle, readyAgentDiffMarker } from "./web";
import { agentPillLabel, agentPillTokens, sidebarChangeCounts } from "./pill-model";
import { observePillTargets } from "./pill-targets";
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

type List = Parameters<typeof observePillTargets>[0];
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
