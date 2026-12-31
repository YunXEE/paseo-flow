# Flow

English | [简体中文](README.zh-CN.md)

## Introduction

Flow is a Paseo plugin for drawing agent workflows on a canvas and running them across your Paseo hosts. Each task node is done by one agent in its own workspace. Decision nodes wait for your choice or for a webhook, such as a GitHub pull request or check. While a run is going, you follow it on the graph, talk to the nodes in the group chat, review each round of deliverables and answer the questions agents leave for you.

### Install

Flow supports Paseo 0.23.0 and requires at least 0.21.0. Enable plugins on each host. All hosts in a run must use the same version of Flow.

On a protected Paseo 0.23 host, use an Owner account to operate Flow. Collaborators can see the plugin UI but lack permission to call Flow by default.

Install the latest release from npm.

```sh
paseo plugin install npm:paseo-flow
```

To match the version on another host, include its version number in the install command.

```sh
paseo plugin install npm:paseo-flow@1.8.1
```

Once `paseo plugin ls paseo-flow` shows `running`, choose **Flow** under Settings → Sidebar → Sidebar view in Paseo. To update, run `paseo plugin update paseo-flow`. Add `--version <version>` to select a specific release.

Paseo 0.22 workspaces without a project can open in the sidebar. Flow only offers workspaces with a project and a directory as execution targets.

## Features

- **Canvas editor**: drag agent nodes and decision nodes onto the grid and connect them. Each agent node has a task description, a list of named deliverables, constraints, suggestions, an Agent Profile, an execution host and an execution workspace. Select areas, copy and paste, and undo and redo. Unsaved changes stay on the device as a draft.
- When you zoom out, node names keep a readable size, long names end in an ellipsis, and the status line shows whenever it fits. Once a node is too small for any text, rest the pointer on it to see its name and status. Selected nodes get a dashed frame at every zoom.
- Open **General settings** from the canvas background or toolbar. Describe the goal and optionally rank suggested Paseo Agent Profiles by purpose. Every node's task starts with the goal. When a node encourages delegation in its Suggestions tab, its agent is pointed to the suggestions. Missing suggestions do not block the run. During a run, change them under **General settings** at the top of the run page and press **Apply to this run**; nodes that start afterwards use the new settings.
- In **Settings → Plugins → Flow → Project settings**, adjust node review. It starts enabled at 45 minutes. When an agent has worked that long without you stepping in, Flow asks it to report its goal, progress and next step with `flow_review`, and a review card appears in the chat. Messages between nodes don’t restart the clock. Turning review off preserves the delay.
- **Navigator** starts disabled. Enable it on the same page. At each heartbeat (every 30 minutes by default), Flow writes a log entry with the state of every node in progress, the usage left and what Flow handled by itself. When a session stops on a usage limit, Flow wakes it after the limit resets. When it stops on another error, Flow wakes it up to three times. If you choose an Agent Profile, a separate session also reports progress and checks whether nodes drift from their tasks or break the rules of their own profiles, at most once per heartbeat interval. The sidebar lists it in its run's group with a status: On track, Needs attention (an agent has a problem, such as drifting from its goal) or Blocked (a node or Navigator itself can't go on, for example on a usage limit). Below the status is the number of checks. Turn on **Arctic tern icon** to give it an icon of its own. The heartbeat rests while every node in progress waits for you or nothing changes for long, and goes on when something changes. The log is on the run page's **Navigator** tab.
- **Workspaces and worktrees**: a node can create a workspace in a chosen worktree, create a Git worktree from a source branch, reuse an existing workspace, or relay the workspace of an earlier node. One graph can hand out tasks across projects.
- Under **New worktree**, type a fixed **Source branch A** such as `dev/0.4.12`. You can save it before the remote branch exists. At launch Flow checks `origin` and fetches that branch. Only a confirmed absence triggers a fallback to `origin/master`, recorded in the run. Connection errors and a missing fallback stop worktree creation. Connections between nodes do not affect the source. Give each parallel node its own **New branch B**. To use a local branch, choose it from **Pick a branch**.
- **Cross-host runs**: a node can run on another connected Paseo host. Each participating host keeps a full copy of the run, advances its own nodes and hands off to the next host.
- **Deliveries** include evidence for each criterion and any configured checks. If any item requires manual review, confirm the whole submission once or request changes with a reason. Revising requirements affects the current run. Previous submissions retain their original requirements.
- Search **Delivery history** by keyword. For an independent run, use **Share deliveries** in the library menu to grant a chosen host read access to that run’s delivered materials. You can revoke the grant. Supported attachments open in Flow’s existing preview. Other files show their paths and receipt details.
- Search **Group chat** by keyword, author or `#sequence`. Use `@node name` or `@everyone` to send a message to matching sessions. Agents can query saved decisions and their original sources with `flow_read_decisions`.
- **Human and webhook decisions**: a decision node waits for your Yes or No, or for a GitHub pull request, an Actions check, a PR comment or a signed delivery from a custom source. Pull requests can auto-merge when GitHub allows it.
- **Edit a running graph**: add nodes or change nodes that haven't started on the run graph, then press Apply to this run. In a cross-host run, a node that hasn't started can also move to another participating host. Existing records are kept.
- **Run page**: the **Flow task** column has five tabs: Log, Details, Changes, Chat and Decisions. Turning Navigator on adds a Navigator tab. You can drag its width, and Flow remembers it. Agents' questions are answered in the node's own Paseo session. After a human decision picks a branch, nodes that can no longer be reached count as done.
- **Blocked nodes** can go on in two ways. **Retry this node** sends your notes to the same session, or to a new one if you archived that session. **Reset session** archives the old session and starts a new one in the same workspace, keeping all changes. A session's system prompt is fixed when the session is created, so after you edit an Agent Profile during a run, reset the session to apply the new settings to that node. Tasks with the same profile that haven't started in this run use them too.
- On a node workspace's **Run graph**, click a node running in another workspace to switch to that workspace with the same node selected. Nodes that continue in an earlier node’s workspace are marked **Relay** in orange-red. The node they continue from isn’t. Clicking a node that shares the workspace keeps you on the run graph, and **Back to chat** opens its session.
- **Sidebar view**: with the Flow sidebar selected, workspaces are grouped by run. Each group shows a segmented progress bar and each workspace's status: Awaiting reply, Awaiting review, Awaiting decision, Blocked, Running, To review or Idle. The run overview groups the first three under **Needs action** and counts blocked nodes separately.
- After a node delivers, its workspace shows To review, and Idle once you have opened the delivery. It stays Idle for as long as the run may come back to it, such as while a pull request has no result yet and could lead to a fix or to the closing node. When a later node takes over by relay, the row shows that node’s status and Relay n/m, and earlier deliveries you haven’t opened no longer need a look.
- A workspace is To archive once the run can’t come back to it and you have viewed its last delivery. In the sidebar’s **Display options**, **Show workspaces to archive** is off by default. While it is off, these workspaces are always hidden, and one you chose yourself is listed under Other workspaces instead. Turn it on to see them in their run’s group. **Show background workspaces** only covers Paseo’s background workspaces.
- **Flow library**: running flows, templates, drafts and run history from every connected host in one place.
- **English and Chinese**: the interface follows the Paseo app language, in English or Simplified Chinese. The briefs and reminders Flow sends to agents are in Chinese for now.

[Tools and access](OVERVIEW.md)

## Experimental

These settings are in the Experimental section of Settings → Plugins → Flow → Project settings in Paseo. They are saved per host and their switches start off. Their behavior may change.

- **Path claims**: once a node starts, its agent declares the folders or files it will change with `flow_declare`. The first node to declare holds them and releases them on delivery. When a path is held, the node queues, and Flow notifies its agent when its turn comes. With path claims on, delivered commits may only change the paths the node holds.
- **Longest hold while others queue**: 1 hour by default. Once a node is queuing, the holder keeps its claim at most this long. If it hasn't delivered by then, the claim passes to the queued node.
- **Git LFS support**: counts changes separately by whether Git LFS manages the file. An LFS pill appears above the composer; press it to open Flow changes, with separate Git and LFS pages. Changes are counted against the same base as Paseo's, so the sidebar's line counts match Paseo's, without the LFS files. A node's Changes tab still counts only that node's deliveries. With path claims also on, Flow locks the LFS files under claimed paths with `git lfs lock` and unlocks them on release.

## Roadmap

- **Autopilot**: an agent approves deliveries and human decisions on your behalf. It decides by confidence and the final goal, and maintains a long-running workflow.

## License

This project is released under the [MIT License](LICENSE).
