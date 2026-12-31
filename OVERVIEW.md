# Flow

Flow lets you draw an agent workflow on a canvas and run it across your Paseo hosts. Each task node runs one agent in its own workspace. Diamond nodes wait for your decision or for a webhook, such as a GitHub pull request or check. While a run is going, you follow it on the graph, read the group chat, review each round of deliverables and answer the questions agents leave for you.

## How it works

- Choose **Flow** under Settings → Sidebar → Sidebar view. Workspaces are grouped by run, and each group shows the run's progress bar. Workspaces outside runs stay under Other workspaces.
- The Flow library lists running flows, templates, drafts and run history from every connected host.
- In the editor, drag task nodes and decision nodes onto the grid and connect them. Each task node has a prompt, named deliverables, constraints, an Agent Profile, an execution host and a workspace. The workspace can be a new one in a chosen worktree, a new Git worktree from a source branch, an existing workspace, or the workspace of an earlier node.
- Type a fixed branch name under **New worktree → Source branch A**. Flow fetches it from `origin` at launch. Only a confirmed missing branch triggers a fallback to `origin/master`. Set a different **New branch B** for each parallel node.
- Open **General settings** from the toolbar or the canvas background to save a goal and an ordered list of suggested profiles with optional descriptions. The goal opens every node's task. A run copies the configuration it starts with; changes made under **General settings** on the run page take effect with **Apply to this run** and reach only nodes that start afterwards. **Encourage subagents** is off by default; when on, the opening brief points the agent to the suggested profiles. A missing suggested profile does not prevent startup.
- A run keeps the Agent Profile settings it started with, also for retries and rework. **Reset session** on a blocked node archives the old session and starts a new one in the same workspace. That node, and tasks with the same profile that haven’t started in this run, then use the profile’s latest settings.
- The main agent can use `flow_message` for group chat, `flow_wait` to ask the user something (the user answers in the node's own session, and that answer resumes the node), `flow_block` to explain a blocker and the action needed, and `flow_finish` to submit work or answer a mention. With path claims enabled it can use `flow_declare`. It answers an automatic node review with `flow_review`. Agents have no Flow tool to confirm a delivery or edit the graph.
- Add one criterion per line to a deliverable. Agents supply an ordered list of evidence. Flow checks completeness. Verifying these claims may require review. Optional checks cover files, commits, commands and links. GitHub Actions checks match the configured repository, workflow path and required jobs to a single attempt on the current workspace HEAD.
- For manual review, check the evidence and confirm the submission once, or request changes with a reason. Answer native questions and Flow questions in the node's own Paseo session. The task card has no reply box. Group messages do not advance local tasks. After a node asks with `flow_wait`, group messages to it are held until you answer.
- Select **Edit requirements** and then **Apply to this run** on the task card. Pending submissions return for revision. Older drafts keep their original requirements and evidence. For multi-host runs, connect to the node’s execution host.
- One call to `flow_read_inputs` lists all direct inputs for the current visit. Supply an item’s `key` to fetch its receipt. Git files stay tied to a commit and path. Flow saves other ordinary files by digest. An LFS pointer alone is marked as missing its original. Reading changes no progress markers.
- A run can span several connected hosts. Each participating host keeps a full copy, advances its own nodes and hands off to the next host.
- You can edit a running graph. Add nodes, change nodes that haven't started, then apply the change to the run. A node that hasn't started can also move to another participating host.

## Queries and sharing

- Use `flow_status` for run state, `flow_read_node` for the task and deliverables, `flow_read_graph` for connections, and `flow_read_overview` for goals and suggested profiles. Use `flow_read_chat` and `flow_read_decisions` for messages, decisions and their sources. The chat view also supports lookup by author, keyword or `#sequence`.
- Use `flow_read_delivery` for completed submissions and `flow_read_search` to find matching text. Pass an authorized `fileRef` to `flow_read_file` for a verified read-only copy, lines or a JSON field. The task card and delivery history use the same attachment previews.
- In the Flow library, choose **Share deliveries** from an independent run’s menu to give a host read-only access to that run’s completed deliveries. Main agents in other Flow runs on the receiving host and their authorized child sessions can query the shared materials.
- New transfers require one Paseo client connected to both hosts. Uncached files are unavailable offline. You can revoke access from the same menu, but recipients keep any copies they saved separately.
- Verified child sessions can query materials within their parent’s scope. Flow rejects their calls to its action tools. The host and provider govern write access through terminals, file tools and third-party services.

## Setup

- Paseo 0.23.0 is supported. The minimum host version is 0.21.0. Enable plugins on each host.
- On a protected Paseo 0.23 host, use an Owner account to operate Flow. Collaborators can see the plugin UI but lack permission to call Flow by default.
- Use matching Flow versions on all hosts for stable releases. Development installations can attempt to sync across versions using the same protocol. One Paseo client must stay connected to all participating hosts for their copies to sync.
- Task nodes use Agent Profiles. Create them in Paseo's settings first.
- Worktree features need projects managed by Git.
- GitHub pull request and check decisions need the GitHub CLI (`gh`) signed in on the host that runs the decision node.
- To receive GitHub webhooks, point your own HTTPS proxy or `gh webhook forward` at the local address the node shows.

## Capabilities and settings

- **Settings → Plugins → Flow → Project settings** apply per host. Node review starts enabled with a 45-minute interval. Enter a positive whole number of minutes. When a node’s agent has worked that long without you stepping in, Flow asks it to restate the goal, what is done and what comes next through `flow_review`, and records the report as a review card in the chat. The clock adds up the agent’s working time across turns and pauses while the agent is idle or waits on a tool permission or a native question. It restarts when you type in the session, answer a question or write to the node in the chat, and when the agent answers a review, delivers, waits or reports a blocker. Messages between nodes, path claims and other Flow calls don’t restart it. Turning review off retains the interval. Multi-host runs use the starting host’s settings.
- Navigator starts disabled. Enable it on the same page. The heartbeat interval defaults to 30 minutes and takes a positive whole number.
  - **Log**: at each heartbeat, the host that started the run records the state of the nodes in progress, the usage left and what Flow handled by itself. The log stays in Flow’s data directory on that host and shows on the **Navigator** tab. Clear cache deletes it.
  - **Waking**: each host wakes only the sessions it runs, and only when their last turn failed. After a usage limit, it waits for the reset time Paseo reports. If it can’t read usage, it tries every 30 minutes, up to 12 times. After other errors it tries after 1, 5 and 15 minutes. Then it leaves the session to you. Sessions that had already stopped for more than 12 hours when you turn Navigator on aren’t woken. Sessions that ended their turn normally, ask a question, wait for a permission or acceptance, or are blocked are never woken.
  - **Direction checks**: if you choose an Agent Profile, Flow creates a workspace and a session for it in the project of a node this host runs. Checks are at least one heartbeat interval apart. While no node is running, Flow checks again only after something has changed. The session has read-only Flow tools and `flow_navigator_report`. It can’t post to the chat, deliver or change the run. The profile governs its terminal and file permissions. It compares each node with its task, delivery requirements, your decisions and the rules of the node’s profile, which it looks up with Paseo’s own `get_agent_status`. It skips the rules on a host that turned Paseo’s tools off. Flow passes reported drift on to running nodes as a chat message and decides nothing for you. Ending the run archives the session and its workspace.
  - **Status in the sidebar**: with an Agent Profile chosen, Navigator’s row shows the number of checks and how the run stands. The most serious of these applies.
    - Blocked: a node is blocked, out of usage, or stopped on an error that Flow no longer retries. Or Navigator’s own session failed, waits for your permission or couldn’t start a check. Or the last report says a node can’t go on, until every node it concerns has run again.
    - Needs attention: a node’s session failed and Flow is still retrying, or the last report says a node drifts from its task.
    - On track: everything else, including nodes that only wait for your reply, review or decision.
  - **Icon**: Navigator has its project’s icon by default. Turn on **Arctic tern icon** to give it one of its own.
  - **Resting**: the heartbeat rests while every node in progress waits for you, only nodes waiting for a limit are left, or several heartbeats in a row see no change. Flow still wakes sessions when a limit resets during a rest.
- A node at work shows what its agent session is doing, as Paseo shows the same session: running, idle after a turn without delivering, needing input for a tool permission, or failed in its last turn.
- Experimental options include path claims, the longest hold while other nodes queue, and Git LFS support. With path claims on, agents declare the paths they will change, first come first served, and release them on delivery. Node changes lists a node's declared paths, the uncommitted changes in them, and the commits each delivery declared.
- With Git LFS support on, Flow counts the files Git LFS manages apart from other Git changes. Paseo's diff pill stays as it is, and an LFS pill beside it shows the changed LFS files and their net size. The pill opens Flow changes in the Explorer, which lists the workspace's changes against the same base as Paseo's line counts, usually the default branch or the base Paseo recorded for its worktree, on a Git page with text diffs and an LFS page with sizes. A binary file that Git LFS doesn't manage counts as an ordinary Git file. The sidebar shows the same line counts as Paseo, without the LFS files, and the number of changed LFS files as `B: N`. A node's Changes tab still counts only that node's deliveries.
- Sidebar display options are saved on the device.
- Unsaved editor changes stay on the device as drafts until you save.
- Clear cache under Settings → Plugins → Flow → Flow data deletes all templates and run history on the host it names.
- The interface follows the Paseo app language and is available in English and Simplified Chinese.

## Data and permissions

- On Paseo 0.23, requests from the UI use the current account’s permissions. Navigator, scheduled checks, webhooks and node dispatch after a request returns use the plugin service account. Local runs can resume after a plugin reload. Cross-host sync still needs a connected client.
- Templates, runs, group chat, decisions and delivery records are stored in the `flow-workbench` folder of each host's Paseo home.
- In a multi-host run, run state, chat and decisions are copied to the other participating hosts over Paseo's host connections.
- Paseo sends node briefs, decisions, chat messages and deliverable requirements to the agent’s provider.
- When you choose a profile for Navigator’s direction checks, each check sends that profile’s provider the Flow’s goal, the state and workspace paths of nodes in progress, and the latest output of up to eight sessions on that host (three messages each, 1,200 characters per message). The session can also read the run’s tasks, chat, decisions, deliveries and pending questions, and deliveries that other hosts share with this one. With Paseo’s own tools, it can read the system prompts and records of node sessions.
- By default, `flow_status` returns pending native Paseo questions from every node in the same run. Each node’s main agent and its authorized child sessions can read other nodes’ question text (up to 2,000 characters per question), request IDs and visit numbers. Paseo may send these results to the calling session’s provider as context. You still answer questions in the original session.
- When an agent or an authorized child session queries deliveries, including those shared from another host, Paseo may send the tool results to that session’s provider as context. Results can include delivery records, selected lines from files, JSON field values and search snippets.
- Flow creates and archives Paseo workspaces and agents for its nodes. It creates Git worktrees and branches, fetches remote source branches, and reads Git status, diffs and commits in node workspaces, and with Git LFS support on, in the workspaces whose composer or sidebar row is on screen. With path claims and Git LFS support both on, it runs `git lfs lock` and `git lfs unlock` on the LFS files a node holds. Ending a run archives every session of the run and the workspaces Flow created, without checking for uncommitted changes.
- With Clean up the local worktree after the PR merges turned on, Flow removes that worktree and deletes its task branch once the merged commit matches the workspace.
- GitHub decisions run `gh` on the host to read pull requests, checks and comments. They merge a pull request only when auto-merge is on or you press Merge PR.
- Webhook decision nodes listen on 127.0.0.1 and verify each delivery's HMAC-SHA256 signature with a secret for that source.
- Command checks run the commands you configure in the node's workspace.

## Limits

- Only the host that started a run can edit its graph, and new nodes must run on one of the run's hosts.
- When a node changes hosts, the decision nodes after it that haven't started are placed again. A node on the starting host can move until it starts. A node on another host can't move once it or a node before it may have started outside the starting host. Flow doesn't sync code between hosts.
- Hosts sync only while a client is connected to them. They catch up after reconnecting.
- Older remote execution modes and mixed development versions may lack new operations. Upgrade participating hosts before using cross-host revisions and sharing.
- Flow sends opening briefs and reminders in Chinese. Most tool descriptions are in English.
