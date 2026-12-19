# Flow

English | [简体中文](README.zh-CN.md)

## Introduction

Flow is a Paseo plugin for drawing agent workflows on a canvas and running them across your Paseo hosts. Each task node is done by one agent in its own workspace. Decision nodes wait for your choice or for a webhook, such as a GitHub pull request or check. While a run is going, you follow it on the graph, talk to the nodes in the group chat, review each round of deliverables and answer the questions agents leave for you.

### Install

Flow supports Paseo 0.22.0 and keeps 0.21.0 as the minimum host version. Enable plugins on the host. For cross-host runs on stable builds, use the same Flow version on each host.

From npm:

```sh
paseo plugin install npm:paseo-flow
```

After 1.8.0 is released, you can also install its GitHub tag.

```sh
paseo plugin install git:YunXEE/paseo-flow --ref v1.8.0
```

Once `paseo plugin ls paseo-flow` shows `running`, choose **Flow** under Settings → Sidebar → Sidebar view in Paseo. To update, run `paseo plugin update paseo-flow`. Add `--ref <tag>` for a GitHub install or `--version <version>` for an npm install.

Paseo 0.22 workspaces without a project can open in the sidebar. Flow only offers workspaces with a project and a directory as execution targets.

### Sync development builds

On a test host without Flow, run `paseo plugin install git:YunXEE/paseo-flow --ref dev/1.8.0`. Each host needs Git, npm and the Paseo CLI. Back up run data and plugin settings before switching from npm. Never run two copies of Flow against the same data directory.

Open Settings → Plugins → Flow → Developer. Select connected Git installations and choose **Update selected**. Flow picks the highest versioned `dev/X.Y.Z` branch in the upstream repository and reloads each selected installation at the same commit. This can briefly interrupt active runs. Compare the displayed revisions and retry hosts that were offline or failed. For CLI updates, specify `--ref` each time or Paseo will check the default branch.

Installations from this Git URL can exchange runs across versions using the same protocol. Update older hosts before assigning them new delivery requirements they cannot enforce.

## Features

- **Canvas editor**: drag agent nodes and decision nodes onto the grid and connect them. Each agent node has a task description, a list of named deliverables, constraints, suggestions, an Agent Profile, an execution host and an execution workspace. Select areas, copy and paste, and undo and redo. Unsaved changes stay on the device as a draft.
- **Workspaces and worktrees**: a node can create a workspace in a chosen worktree, create a Git worktree from a source branch, reuse an existing workspace, or relay the workspace of an earlier node. One graph can hand out tasks across projects.
- Under **New worktree**, type a fixed **Source branch A** such as `dev/0.4.12`. You can save it before the remote branch exists. At launch Flow checks `origin` and fetches that branch. Only a confirmed absence triggers a fallback to `origin/master`, recorded in the run. Connection errors and a missing fallback stop worktree creation. Connections between nodes do not affect the source. Give each parallel node its own **New branch B**. To use a local branch, choose it from **Pick a branch**.
- **Cross-host runs**: a node can run on another connected Paseo host. Each participating host keeps a full copy of the run, advances its own nodes and hands off to the next host.
- **Deliverable checks and review**: Flow checks each deliverable as a file, a Git commit, a command or a pull request link. When a delivery can't be checked automatically, you confirm it or request changes. Images, HTML, documents and videos keep a preview as delivered, so you can compare candidates across rounds.
- **Group chat and decisions**: nodes talk in the Flow chat, and `@node name` or `@Everyone` sends a message into the matching sessions. The decisions you record go to every node with each brief and review reminder.
- **Human and webhook decisions**: a decision node waits for your Yes or No, or for a GitHub pull request, an Actions check, a PR comment or a signed delivery from a custom source. Pull requests can auto-merge when GitHub allows it.
- **Edit a running graph**: add nodes or change nodes that haven't started on the run graph, then press Apply to this run. Existing records are kept.
- **Sidebar view**: with the Flow sidebar selected, workspaces are grouped by run. Each group shows a segmented progress bar and each node's status: Awaiting reply, Awaiting review, Awaiting decision, Blocked, Running or Done. The run overview groups the first three under **Needs action** and counts blocked nodes separately.
- **Flow library**: running flows, templates, drafts and run history from every connected host in one place.
- **English and Chinese**: the interface follows the Paseo app language, in English or Simplified Chinese. The briefs and reminders Flow sends to agents are in Chinese for now.

## Experimental

These settings are in the Experimental section of Settings → Plugins → Flow → Project settings in Paseo. They are saved per host and their switches start off. Their behavior may change.

- **Path claims**: once a node starts, its agent declares the folders or files it will change with `flow_declare`. The first node to declare holds them and releases them on delivery. When a path is held, the node queues, and Flow notifies its agent when its turn comes. With path claims on, delivered commits may only change the paths the node holds.
- **Longest hold while others queue**: 1 hour by default. Once a node is queuing, the holder keeps its claim at most this long. If it hasn't delivered by then, the claim passes to the queued node.
- **Git LFS support**: counts changes separately by whether Git LFS manages the file. An LFS pill appears above the composer; press it to open Flow changes, with separate Git and LFS pages. With path claims also on, Flow locks the LFS files under claimed paths with `git lfs lock` and unlocks them on release.

## Roadmap

- **Autopilot**: an agent approves deliveries and human decisions on your behalf. It decides by confidence and the final goal, and maintains a long-running workflow.

## License

This project is released under the [MIT License](LICENSE).
