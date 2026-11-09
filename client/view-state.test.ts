import assert from "node:assert/strict";
import { test } from "node:test";
import { requestSchema } from "../shared/changes";
import { sameDataset, selectionKey } from "./view-state";

test("filtering and paging can retain the displayed dataset, scope changes cannot", () => {
  const a = requestSchema.parse({ cwd: "D:/Repo", scope: "workspace", workspaceName: "【玩家】" });
  assert(sameDataset(a, { ...a, category: "code", search: "Player", offset: 60 }));
  assert(sameDataset(a, { ...a, category: "binary", lfsOnly: true }));
  assert(!sameDataset(a, { ...a, scope: "repository" }));
  assert(!sameDataset(a, { ...a, workspaceId: "another-workspace" }));
  assert.notEqual(selectionKey(a.cwd, "workspace", "commit", a.workspaceName, "", "one"), selectionKey(a.cwd, "workspace", "commit", a.workspaceName, "", "two"));
  assert(!sameDataset(a, { ...a, agentTitle: "different" }));
  assert.notEqual(selectionKey(a.cwd, "agent", "commit", a.workspaceName, "A"), selectionKey(a.cwd, "workspace", "commit", a.workspaceName, "A"));
});
