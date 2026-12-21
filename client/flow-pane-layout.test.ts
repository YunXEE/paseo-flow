import assert from "node:assert/strict";
import test from "node:test";
import { needsShortTabs, runTaskWidth, titleWidth } from "./flow-pane-layout";

test("运行页右栏约占三分之一，最宽 500，拖动后记住宽度，但始终给运行图留出空间", () => {
  assert.equal(runTaskWidth(0), 500);
  assert.equal(runTaskWidth(1456), 500);
  assert.equal(runTaskWidth(1130), 407);
  assert.equal(runTaskWidth(900), 340);
  assert.equal(runTaskWidth(1130, 620), 620);
  assert.equal(runTaskWidth(1130, 900), 710);
  assert.equal(runTaskWidth(1130, 200), 340);
});

test("签页均分整行：最宽的完整标题放得进自己那一份才用全称，字号变大时更早改用简称", () => {
  assert.equal(titleWidth("节点记录", 14), 56);
  // Measured in Chromium at 14 px: 59.5, 57 and 63.5. The estimate stays close and errs wide on Han text.
  assert.ok(Math.abs(titleWidth("Flow 群聊", 14) - 60) <= 4);
  assert.ok(Math.abs(titleWidth("Changes", 14) - 57) <= 4);
  assert.ok(Math.abs(titleWidth("Decisions", 14) - 63.5) <= 4);
  const zh = ["节点记录", "节点说明", "节点更改", "Flow 群聊", "用户决策"];
  // The run page's task at 1130 and the Flow task beside a conversation, each less its 16-point insets.
  assert.equal(needsShortTabs(zh, 14, 407 - 32), false);
  assert.equal(needsShortTabs(zh, 14, 395 - 32), false);
  assert.equal(needsShortTabs(zh, 14, 340 - 32), true);
  assert.equal(needsShortTabs(zh, 16, 395 - 32), true);
  assert.equal(needsShortTabs(zh.slice(0, 4), 14, 340 - 32), false);
  assert.equal(needsShortTabs(["Node record", "Node description", "Node changes", "Flow chat", "Decisions"], 14, 500 - 32), true);
  assert.equal(needsShortTabs(zh, 14, 0), false);
});
