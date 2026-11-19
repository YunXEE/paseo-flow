import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSidebarStyle, migrateSidebarStyle } from "./sidebar-style";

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
