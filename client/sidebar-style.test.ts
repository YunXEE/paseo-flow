import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSidebarStyle, migrateSidebarStyle, sidebarStyleControls } from "./sidebar-style";
import { SidebarStyleEdits } from "./sidebar-style-edits";

test("the session indent control is retired without rejecting saved sidebar styles", () => {
  assert.deepEqual(sidebarStyleControls.map(c => c.key), ["fontSize", "padding", "radius"]);
  assert.equal(migrateSidebarStyle({...defaultSidebarStyle, indent:24}).indent, 24);
});

test("the old untouched sidebar follows the new defaults while saved custom styles survive", () => {
  const previous = { fontSize: 14, padding: 8, indent: 22, radius: 8, accent: null };
  assert.deepEqual(defaultSidebarStyle, { fontSize: 14, padding: 4, indent: 12, radius: 8, accent: null });
  assert.deepEqual(migrateSidebarStyle(previous), defaultSidebarStyle);
  for (const change of [{ padding: 7 }, { accent: "#556677" }]) {
    const custom = { ...previous, ...change };
    assert.deepEqual(migrateSidebarStyle(custom), custom);
  }
  assert.deepEqual(migrateSidebarStyle({ ...defaultSidebarStyle, radius: 16, padding: 6 }, 2), { ...defaultSidebarStyle, padding: 6 });
  assert.equal(migrateSidebarStyle({ ...defaultSidebarStyle, radius: 12 }, 2).radius, 12);
});

test("live drags preserve the latest value across slow device writes and editor unmount", async () => {
  const edits = new SidebarStyleEdits();
  let release!: (ok: boolean) => void;
  const original = { values: defaultSidebarStyle, revision: "initial", reload: async () => {},
    save: async (style: typeof defaultSidebarStyle) => {
      assert.equal(style.fontSize, 15);
      return new Promise<boolean>(resolve => { release = resolve; });
    } };
  edits.change({ fontSize: 15 });
  const first = edits.flush(original);
  edits.change({ fontSize: 18 });
  edits.change({ indent: 26 });
  assert.deepEqual(edits.getSnapshot().patch, { fontSize: 18, indent: 26 });
  release(true);
  await first;
  await edits.flush(original);
  const onceSaved = { ...defaultSidebarStyle, fontSize: 15 };
  const final = { ...onceSaved, fontSize: 18, indent: 26 };
  await edits.flush({ ...original, values: onceSaved, revision: "second", save: async (style, revision) => {
    assert.equal(revision, "second");
    assert.deepEqual(style, final);
    return true;
  } });
  await edits.flush({ ...original, values: final, revision: "third" });
  assert.equal(edits.getSnapshot().pending, false);
});

test("a revision conflict reloads and reapplies just the edited fields", async () => {
  const edits = new SidebarStyleEdits();
  let reloads = 0;
  const stale = { values: defaultSidebarStyle, revision: "old", save: async () => false, reload: async () => { reloads++; } };
  edits.change({ radius: 5 });
  await edits.flush(stale);
  await edits.flush(stale);
  assert.equal(reloads, 1);
  assert.equal(edits.getSnapshot().failed, true);
  const otherEditor = { ...defaultSidebarStyle, accent: "#abcdef" };
  await edits.flush({ ...stale, values: otherEditor, revision: "current", save: async style => {
    assert.deepEqual(style, { ...otherEditor, radius: 5 });
    return true;
  } });
  await edits.flush({ ...stale, values: { ...otherEditor, radius: 5 }, revision: "saved" });
  assert.equal(edits.getSnapshot().failed, false);
  assert.equal(edits.getSnapshot().pending, false);
});
