# Flow

Flow lets you draw an agent workflow on a canvas and run it across your Paseo hosts. Each task node runs one agent in its own workspace. Diamond nodes wait for your decision or for a webhook, such as a GitHub pull request or check. While a run is going, you follow it on the graph, read the group chat, review each round of deliverables and answer the questions agents leave for you.

## How it works

- Choose **Flow** under Settings → Sidebar → Sidebar view. Workspaces are grouped by run, and each group shows the run's progress bar. Workspaces outside runs stay under Other workspaces.
- The Flow library lists running flows, templates, drafts and run history from every connected host.
- In the editor, drag task nodes and decision nodes onto the grid and connect them. Each task node has a prompt, named deliverables, constraints, an Agent Profile, an execution host and a workspace. The workspace can be a new one in a chosen worktree, a new Git worktree from a source branch, an existing workspace, or the workspace of an earlier node.
- When a run reaches a node, Flow creates the node's workspace and agent and sends it a brief. The agent reports deliverables, commits and artifacts with the tools Flow adds (`flow_finish`, `flow_wait`, `flow_block` and `flow_read_chat`).
- Flow checks each configured deliverable: files, commits, commands or pull request links. When a deliverable can't be checked, you review the candidate and confirm it or send feedback.
- A run can span several connected hosts. Each participating host keeps a full copy, advances its own nodes and hands off to the next host.
- You can edit a running graph. Add nodes, change nodes that haven't started, then apply the change to the run.

## Setup

- Paseo 0.21.x, with plugins enabled on each host. Tested on Windows and macOS.
- Every host in a run needs the same Flow version. One Paseo client must stay connected to all participating hosts for their copies to sync.
- Task nodes use Agent Profiles. Create them in Paseo's settings first.
- Worktree features need projects managed by Git.
- GitHub pull request and check decisions need the GitHub CLI (`gh`) signed in on the host that runs the decision node.
- To receive GitHub webhooks, point your own HTTPS proxy or `gh webhook forward` at the local address the node shows.

## Capabilities and settings

- Project settings under Settings → Plugins → Flow choose, per project, Paseo's native view, Flow with native diff, or Flow with categorized changes. Categorized changes group code, binary assets and unpushed commits.
- Sidebar display options and sidebar style are saved on the device.
- Unsaved editor changes stay on the device as drafts until you save.
- Clear cache under Settings → Plugins → Flow → Flow data deletes all templates and run history on the host it names.
- The interface follows the Paseo app language and is available in English and Simplified Chinese.

## Data and permissions

- Templates, runs, group chat, decisions and delivery records are stored in the `flow-workbench` folder of each host's Paseo home.
- In a multi-host run, run state, chat and decisions are copied to the other participating hosts over Paseo's host connections.
- Node briefs, decisions, chat messages and deliverable requirements go to agents through Paseo, which sends them to the agent's provider.
- Flow creates and archives Paseo workspaces and agents for its nodes. It creates Git worktrees and branches, fetches remote source branches, and reads Git status, diffs and commits in node workspaces.
- With Clean up the local worktree after the PR merges turned on, Flow removes that worktree and deletes its task branch once the merged commit matches the workspace.
- GitHub decisions run `gh` on the host to read pull requests, checks and comments. They merge a pull request only when auto-merge is on or you press Merge PR.
- Webhook decision nodes listen on 127.0.0.1 and verify each delivery's HMAC-SHA256 signature with a secret for that source.
- Command checks run the commands you configure in the node's workspace.

## Limits

- Only the host that started a run can edit its graph, and new nodes must run on one of the run's hosts.
- Hosts sync only while a client is connected to them. They catch up after reconnecting.
- Hosts on different Flow versions can't start or sync a run together.
- The briefs, reminders and tool descriptions Flow sends to agents are written in Chinese.
