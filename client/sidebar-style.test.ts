import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSidebarStyle, migrateSidebarStyle, sidebarStyleControls } from "./sidebar-style";
import { SidebarStyleEdits } from "./sidebar-style-edits";

test("the session indent control is retired without rejecting saved sidebar styles", () => {
  assert.deepEqual(sidebarStyleControls.map(c => c.key), ["fontSize", "padding", "radius"]);
  const custom={...defaultSidebarStyle,fontSize:17,padding:5,radius:6,accent:"#554433"};
  for(const version of [1,2,3,4]){
    const legacy=JSON.parse(JSON.stringify({...custom,indent:24}));
    assert.deepEqual(migrateSidebarStyle(legacy,version),custom);
    assert.deepEqual(migrateSidebarStyle(custom,version),custom);
  }
  assert.deepEqual(migrateSidebarStyle({},3),defaultSidebarStyle);
  assert.throws(()=>migrateSidebarStyle({...custom,unknownKey:1},3));
});

test("the old untouched sidebar follows the new defaults while saved custom styles survive", () => {
  const previous = { fontSize: 14, padding: 8, indent: 22, radius: 8, accent: null };
  assert.deepEqual(defaultSidebarStyle, { fontSize: 14, padding: 4, radius: 8, accent: null });
  assert.deepEqual(migrateSidebarStyle(previous), defaultSidebarStyle);
  for (const change of [{ padding: 7 }, { accent: "#556677" }]) {
    const custom = { ...previous, ...change };
    const {indent,...expected}=custom;
    assert.deepEqual(migrateSidebarStyle(custom), expected);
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
  edits.change({ radius: 6 });
  assert.deepEqual(edits.getSnapshot().patch, { fontSize: 18, radius: 6 });
  release(true);
  await first;
  await edits.flush(original);
  const onceSaved = { ...defaultSidebarStyle, fontSize: 15 };
  const final = { ...onceSaved, fontSize: 18, radius: 6 };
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
