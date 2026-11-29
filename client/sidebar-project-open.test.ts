import assert from "node:assert/strict";
import { test } from "node:test";
import { desktopProjectOpenActions } from "./sidebar-project-open";

test("desktop project actions pass only the confirmed local placement to the Paseo preload", async () => {
  const calls: unknown[] = [];
  const bridge = {
    window: { async openNew(options: unknown) { calls.push(options); } },
    editor: { async openTarget(options: unknown) { calls.push(options); } },
  };
  const paths: Record<string, string> = { mac: " /Users/dev/Flow ", win: "D:\\Dev\\Flow" };
  const lookup = (host: string) => paths[host] ?? "";
  const opened = desktopProjectOpenActions(bridge, "mac", "finder", lookup);
  await opened.openInNewWindow!();
  await opened.openInFileManager!();
  assert.deepEqual(calls, [
    { pendingOpenProjectPath: "/Users/dev/Flow" },
    { editorId: "finder", workspacePath: "/Users/dev/Flow" },
  ]);
  assert.deepEqual(desktopProjectOpenActions(bridge, "other-host", "finder", lookup), {});
  assert.deepEqual(desktopProjectOpenActions(bridge, undefined, "finder", lookup), {});
});

test("each desktop action requires its own bridge capability and file manager discovery", async () => {
  const failure = new Error("Unable to open folder");
  const editor = { async openTarget() { throw failure; } };
  const lookup = () => "/project";
  assert.deepEqual(desktopProjectOpenActions(undefined, "mac", "finder", lookup), {});
  assert.deepEqual(desktopProjectOpenActions({ editor }, "mac", undefined, lookup), {});
  const actions = desktopProjectOpenActions({ editor }, "mac", "finder", lookup);
  assert.equal(actions.openInNewWindow, undefined);
  await assert.rejects(actions.openInFileManager!, failure);
});
