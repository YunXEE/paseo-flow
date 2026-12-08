import assert from "node:assert/strict";
import test from "node:test";
import type { Drawing } from "../shared/flow";
import { createDraft, draftLimit, forgetDraft, mergeDrafts, persistableDrafts, persistedDrafts, readStoredDrafts,
  rememberDraft, restoreDraft, sessionDrafts, syncDrafts, type DraftDocument, type FlowDraft } from "./flow-drafts";

const drawing = (id: string, revision: number, name = "Flow " + id): Drawing => ({ id, name, revision, entry: null, nodes: [] });
const draft = (host: string, flow: string, savedAt: number, base = 1): FlowDraft => createDraft(host, drawing(flow, base), savedAt);

function clearSession() {
  const store = (globalThis as Record<symbol, { entries: Map<string, unknown> } | undefined>)[Symbol.for("paseo-flow.drafts.v1")];
  store?.entries.clear();
}

/** An in-memory device document with the revision check of `useSettings().save`. */
function deviceDocument(initial: unknown[] = []) {
  let revision = 1, drafts = initial;
  const writes: FlowDraft[][] = [];
  const document = (): DraftDocument => ({
    status: "ready", values: { drafts }, revision: String(revision),
    async save(values, expected) {
      if (expected !== String(revision)) return false;
      drafts = values.drafts; revision++; writes.push(values.drafts as FlowDraft[]);
      return true;
    },
  });
  return { document, writes, write(next: unknown[]) { drafts = next; revision++; } };
}

test("草稿按起始版本恢复：同版本继续编辑，旧版本等待选择，未保存的模板恢复为新模板", () => {
  const saved = drawing("flow1", 3);
  assert.equal(restoreDraft(undefined, saved), null);

  const current = restoreDraft(createDraft("host", { ...drawing("flow1", 3), name: "改名" }), saved);
  assert.equal(current?.kind, "current");
  assert.equal(current?.kind === "current" && current.drawing.name, "改名");

  const stale = restoreDraft(createDraft("host", { ...drawing("flow1", 2), name: "旧稿" }), saved);
  assert.equal(stale?.kind, "stale");
  // Opening a stale draft saves over the newer revision, so it carries that revision.
  assert.equal(stale?.kind === "stale" && stale.drawing.revision, 3);
  assert.equal(stale?.kind === "stale" && stale.draft.base, 2);

  const unsaved = restoreDraft(createDraft("host", drawing("fresh", 0)), undefined);
  assert.equal(unsaved?.kind, "unsaved");
  assert.equal(unsaved?.kind === "unsaved" && unsaved.drawing.revision, 0);
  // The library already lost this template; the draft still reopens as a new one.
  assert.equal(restoreDraft(createDraft("host", drawing("flow1", 3)), undefined)?.kind, "unsaved");
});

test("无法读取的草稿不会被当成模板打开", () => {
  const saved = drawing("flow1", 1);
  assert.equal(restoreDraft({ ...draft("host", "flow1", 1), drawing: { id: "flow1", name: "", nodes: "x" } }, saved)?.kind, "invalid");
  assert.equal(restoreDraft({ ...draft("host", "flow1", 1), drawing: drawing("other", 1) }, saved)?.kind, "invalid");
  assert.deepEqual(readStoredDrafts([draft("host", "flow1", 5), { host: "host" }, null, "x"]).map(d => d.flow), ["flow1"]);
});

test("本会话的修改覆盖设备副本，删除标记移除旧草稿，最新的在前", () => {
  const stored = [draft("host", "a", 1), draft("host", "b", 2), draft("peer", "c", 3)];
  const merged = mergeDrafts(stored, [
    { host: "host", flow: "a", draft: draft("host", "a", 10) },
    { host: "host", flow: "b", draft: null },
  ]);
  assert.deepEqual(merged.map(d => [d.host, d.flow, d.savedAt]), [["host", "a", 10], ["peer", "c", 3]]);
});

test("写回设备时至少保留最新一份草稿，其余受数量和大小限制", () => {
  const many = Array.from({ length: draftLimit + 3 }, (_, i) => draft("host", "f" + i, 100 - i));
  assert.equal(persistableDrafts(many).length, draftLimit);
  const big = { ...draft("host", "big", 200), name: "x".repeat(5000) };
  assert.deepEqual(persistableDrafts([big, ...many], 1000).map(d => d.flow), ["big"]);
  const size = JSON.stringify(many[0]).length;
  assert.equal(persistableDrafts(many, size * 2 + 1).length, 2);
});

test("每个主机只写回自己的草稿，其他主机的条目原样保留", () => {
  const stored = [draft("peer", "p", 5), draft("host", "old", 1)];
  const next = persistedDrafts(stored, "host", [
    { host: "host", flow: "new", draft: draft("host", "new", 9) },
    { host: "host", flow: "old", draft: null },
    // The peer's own installation writes this one.
    { host: "peer", flow: "p", draft: null },
    { host: "peer", flow: "q", draft: draft("peer", "q", 8) },
  ]);
  assert.deepEqual(next.map(d => [d.host, d.flow]), [["host", "new"], ["peer", "p"]]);
});

test("后一次编辑总排在前一次之后，即使在同一毫秒内", () => {
  clearSession();
  rememberDraft(draft("host", "flow1", 50));
  rememberDraft({ ...draft("host", "flow1", 50), name: "第二次" });
  const [entry] = [...sessionDrafts()];
  assert.equal(entry.draft?.name, "第二次");
  assert.equal(entry.draft?.savedAt, 51);
  clearSession();
});

test("同步只在有变化时写入，删除写回后清掉删除标记，冲突时报告重试", async () => {
  clearSession();
  const device = deviceDocument([draft("peer", "p", 1)]);
  assert.equal(await syncDrafts({ ...device.document(), status: "loading" }, "host"), "unavailable");
  assert.equal(await syncDrafts({ ...device.document(), status: "invalid" }, "host"), "unavailable");
  assert.equal(await syncDrafts(device.document(), "host"), "same");

  rememberDraft(draft("host", "flow1", 10));
  assert.equal(await syncDrafts(device.document(), "host"), "saved");
  assert.deepEqual(device.writes.at(-1)?.map(d => [d.host, d.flow]), [["host", "flow1"], ["peer", "p"]]);
  assert.equal(await syncDrafts(device.document(), "host"), "same");

  // Another window wrote first: the stale revision fails and nothing is lost.
  const before = device.document();
  device.write([draft("peer", "p", 1), draft("host", "flow1", 10), draft("host", "other-window", 11)]);
  rememberDraft(draft("host", "flow2", 12));
  assert.equal(await syncDrafts(before, "host"), "conflict");
  assert.equal(await syncDrafts(device.document(), "host"), "saved");
  assert.deepEqual(device.writes.at(-1)?.map(d => d.flow), ["flow2", "other-window", "flow1", "p"]);

  forgetDraft("host", "flow1");
  forgetDraft("peer", "p");
  assert.equal(await syncDrafts(device.document(), "host"), "saved");
  assert.deepEqual(device.writes.at(-1)?.map(d => d.flow), ["flow2", "other-window", "p"]);
  assert.ok([...sessionDrafts()].some(entry => entry.flow === "flow1" && !entry.draft));
  // Once the document no longer has the draft, a later draft from another window is kept.
  assert.equal(await syncDrafts(device.document(), "host"), "same");
  assert.ok(![...sessionDrafts()].some(entry => entry.flow === "flow1"));
  assert.ok([...sessionDrafts()].some(entry => entry.flow === "p" && !entry.draft));
  clearSession();
});
