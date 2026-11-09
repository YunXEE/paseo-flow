# Paseo categorized changes

Paseo plugin for reviewing code, Unity assets, binary files and file revisions in the right Explorer pane. Ownership follows Workspace → Agent → Commit. A Workspace contains only commits retained by its own Agents, including archived and internal Agents, regardless of labels or Agent directories. Labels never establish ownership; unlabelled or empty Workspaces never fall back to repository scope. Sidebar and Workspace panel share one dataset; Agent scope remains limited to that Agent. Commits are deduplicated by hash within each scope.

See [OVERVIEW.md](OVERVIEW.md) for user-facing behavior and limits.

## Local development

```sh
npm install
npm run typecheck
npm test
paseo plugin install /absolute/path/to/paseo-umbra-changes
```

After editing source, typecheck and run `paseo plugin reload paseo-umbra-changes`. No daemon restart is needed. In a conversation, use `/changes`, or open Command Center and select the agent or workspace changes command.

## Verification

`npm test` builds isolated temporary Git histories and local bare remotes. It checks scope matching, file types, same-size binary edits, LFS payload sizes, renames, untracked files, code line counts, file revisions, pagination, repository immutability, workspace Agent selection and push filtering. It also verifies that a push clears pending counts while HEAD stays unchanged. Set `CHANGES_REPO` to the inspected repository and run `npm run smoke` to check the installed plugin, client compilation, live repository RPCs and error handling without controlling the app UI.

The final visual check is manual: open the right panel in a wide desktop and compact client, compare the default Workspace pending overview with its sidebar row, verify stats remain visible beside shortcut hints and menus, switch theme, select Agent / Workspace / repository, drill into one commit and return to the overview, search a Unity asset under Binary, enable unchanged files in the working view, and expand its version history.

The desktop/web sidebar adapter is implemented only in `client/web.ts`. It targets the installed 0.15.x workspace-row test IDs and the original two-number diff container, inserts an adjacent presentation node, and restores the original display on teardown. No installed Paseo files are modified. The native mobile client uses the standard sidebar. DOM tests check host isolation, repeated updates, unavailable-data fallback, native-node preservation, and teardown. Scan/cache tests check single-flight behavior and that filtering does not rescan the repository. The smoke test reports cold-scan and cached-filter timing. All files use exactly two review types: ordinary text exposes line diffs, while binary and Unity YAML/JSON assets use A/D/E, sizes and whole-file revisions. LFS remains a subset inside the Binary card.

The Agent composer pill uses `addComposerPill`, mounted icon hooks and an owned paginated Agent directory subscription. It shows Agent-scoped code/binary net changes and unpublished Commit count; its popover lists binary A/D/E, sizes, LFS and commits, with a link to the Agent panel. Desktop/web presentation adapts only that pill's own composer track, hides the old Workspace diff pill and restores it on errors or teardown. Native clients retain the host's Workspace pill alongside the official Agent contribution. Verify switching Agents, opening the popover, pushing and count updates, and plugin disable/reload manually. Regression tests cover per-pane isolation, zero formatting, directory pagination/reconnect/moves/archives and cleanup during pending bootstrap.

## Repository layout

`client/` contains React Native panels, `server/` contains read-only Git inspection, and `shared/` contains RPC contracts and title matching. The plugin has no Unity Editor dependency and does not modify Unity project files.

No GitHub remote or public release is created by local installation. Before publishing, choose the target repository and license, review repository contents, and push the local commits using the intended GitHub account.
