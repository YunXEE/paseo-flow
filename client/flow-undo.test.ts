import assert from "node:assert/strict";
import test from "node:test";
import { createHistory } from "./flow-undo";

test("连续输入同一字段合并成一步撤销，停顿、换字段或输入过久时另起一步", () => {
  const history = createHistory<string>();
  // Typing "abc" into the task description.
  history.record("", "n1:prompt", 0);
  history.record("a", "n1:prompt", 300);
  history.record("ab", "n1:prompt", 600);
  assert.equal(history.undo("abc"), "");
  assert.equal(history.canUndo, false);
  assert.equal(history.redo(""), "abc");

  const steps = createHistory<number>();
  steps.record(0, "n1:prompt", 0);
  steps.record(1, "n1:prompt", 2500);       // after a pause
  steps.record(2, "n1:name", 2600);         // another field
  steps.record(3, undefined, 2700);         // a move or a new link
  steps.record(4, undefined, 2750);
  assert.deepEqual([steps.undo(5), steps.undo(4), steps.undo(3), steps.undo(2), steps.undo(1)], [4, 3, 2, 1, 0]);

  const long = createHistory<number>();
  for (let t = 0; t <= 6000; t += 500) long.record(t, "n1:prompt", t);
  // A burst longer than five seconds splits, so one undo never drops minutes of typing.
  assert.equal(long.undo(6500), 5500);
  assert.equal(long.undo(5500), 0);
});

test("撤销后的输入另起一步，新的编辑清空重做", () => {
  const history = createHistory<string>();
  history.record("", "title", 0);
  assert.equal(history.undo("a"), "");
  history.record("", "title", 100);
  history.record("b", "title", 200);
  assert.equal(history.canRedo, false);
  assert.equal(history.undo("bc"), "");
  assert.equal(history.canUndo, false);
});

test("撤销历史最多保留 80 步", () => {
  const history = createHistory<number>();
  for (let i = 0; i < 100; i++) history.record(i);
  let count = 0, current = 100;
  for (let previous = history.undo(current); previous !== undefined; previous = history.undo(current)) { current = previous; count++; }
  assert.equal(count, 80);
  assert.equal(current, 20);
});
