# Flow

English · [简体中文](README.zh-CN.md)

Flow is a Paseo plugin for handing work from one agent to another. Draw the steps, specify what each agent should deliver, and choose where to pause for review. Save the graph as a template to reuse it next time.

[Install](#install) · [First run](#first-run) · [Deliveries and decisions](#deliveries-and-decisions) · [Troubleshooting](#troubleshooting) · [Workspaces and hosts](#workspaces-and-hosts) · [GitHub and webhooks](#github-and-webhooks) · [Project settings](#project-settings) · [Data and permissions](#data-and-permissions) · [Agent tools](#agent-tools)

## Install

Flow supports Paseo 0.23.0 and requires at least 0.21.0. Enable plugins on the host where you'll run tasks, then run these commands.

```sh
paseo plugin install npm:paseo-flow
paseo plugin ls paseo-flow
```

Once the status reads `running`, open **Flow library** in the Paseo sidebar. To group workspaces by run, choose **Flow** under **Settings → Sidebar → Sidebar view**.

- Add a project to Paseo and create at least one profile under **Agent Profiles** in settings. Each agent node needs a profile. You can use the same one for several nodes.
- On protected Paseo 0.23 hosts, use an Owner account. Collaborators can see the interface but lack permission to use Flow by default.
- To update, run `paseo plugin update paseo-flow`. Add `--version <version>` to select a specific release.

Use the same release on all hosts in a run. To install 1.8.1, run the following command on each host.

```sh
paseo plugin install npm:paseo-flow@1.8.1
```

## First run

Suppose a customer reports that clearing the search box leaves the product list empty. Have two agents turn this report into manual test cases. You can try the workflow with one host and one profile, without GitHub or a running application.

**Write reproduction steps → Design regression tests → Review the test cases yourself**

### 1. Create a flow

In **Flow library**, select **New flow**. Use the pencil next to the name to rename it “Restore the list after clearing search”. Open **General settings** and enter the following **Flow goal**. Every agent sees it at the start of its task.

> Turn the bug report into manual regression test cases. Deliver the text here. Leave files unchanged and don't run the tests.

### 2. Ask the first agent to organize the report

Select **Agent** on the toolbar and tap an empty spot on the canvas. The first node becomes the start automatically. Select it and fill in its properties. On a narrow screen, tap **Properties** to open the panel.

| Field | Value |
| --- | --- |
| Node name | Write reproduction steps |
| Task | Searching for a product that doesn't exist empties the list. Clearing the search box leaves it empty until the page reloads. Write the steps in order and distinguish the actual result from the expected result. |
| Execution host | Your current host |
| Execution workspace | Choose **New workspace → Choose worktree**, then select a project and an existing worktree |
| Paseo Agent Profile | Select the profile you prepared |

Open **Deliverables** (**Outputs** on small screens), select **Add deliverable**, and name it “Reproduction steps”. Under **Delivery description**, enter “List the steps, actual result, and expected result in order.” Leave **Manual approval** off so the next agent can start as soon as this one delivers.

### 3. Ask the second agent to design the tests

Place another **Agent** node and name it “Design regression tests”. Drag from the small circle on the right edge of the first node to the second node. You can also tap the circle, then the second node. Leave **Set as start** on for the first node only.

Choose the same host, worktree, and profile for the second node. Enter this **Task**.

> Read the reproduction steps from the previous agent. Write two test cases for clearing the search box, one after a search with matches and one after a search with no matches. Make clear that the expected results haven't been tested yet.

Under **Deliverables**, add “Regression tests”. Use “Give the starting conditions, actions, and expected result for each case” as the description. Select **Add criterion** once for each of these two criteria.

1. One case starts with a matching result and the other with no matches.
2. Both cases name the products that should reappear when the search is cleared, without refreshing the page.

Turn on **Manual approval** for this deliverable. Leave **Check** at its default on both nodes.

### 4. Run the flow and review the result

Select **Run this flow**. If **Choose hosts** appears, leave only this host selected and press **Start run**. Flow saves your changes to the template before starting.

Open the run under **Flow library → Running**. If two entries have the same name, choose the one showing progress. The one with a version number is the template.

Select “Design regression tests” on the graph and open **Log** in **Flow task**. On a phone, tap **Flow task** below the canvas first. When the second agent submits, you'll see **Awaiting review** and the evidence for both criteria.

- **Request changes** if a test only says “The list goes back to normal.” In **Reason for return**, try “Name the products visible before searching and list which ones should reappear after clearing the search.” Select **Return for changes** and wait for the same node to submit again.
- **Confirm delivery** when you can verify both cases. If the list starts with apples and pears, clearing a search for either “apple” or “banana” should bring back both apples and pears without a page refresh.

### 5. End the run

Return to **Flow library**. When you see **Path complete, waiting for you to end it**, open **⋮ → End run** beside the run. You can revisit the graph, chat, and deliveries under **Run history**.

When the next bug report arrives, open the saved template, replace the report in the first node, and select **Run this flow**. Runs don't start on a schedule. To save a template without starting a run, select **Save**. Unsaved edits stay on this device as a draft.

**If a task changed files, commit anything you want to keep before ending the run.** Flow archives the run's sessions and the workspaces it created. See [Data and permissions](#data-and-permissions) for details on which directories are removed.

## Deliveries and decisions

### Choose where to pause

| What you want to do | How to set it up | What happens |
| --- | --- | --- |
| Review the work | Turn on **Manual approval** for a deliverable | The entire submission waits for approval. You can send it back to the same node |
| Choose the next step | Add a **Human decision** and name it with a question | Your **Yes** or **No** selects the outgoing connection |
| Wait for an external result | Add a **Webhook** and choose an event source | A pull request, check, comment, or custom event selects the path |

For example, add a human decision called “Ready to implement?” after the planning node. Connect **Yes** to implementation and **No** back to the planning node. When you choose **No**, explain what should change and select **Send feedback**. To review the plan only once, give the planning node a deliverable and leave **Manual approval** off.

New deliverables start with manual approval off. Turning it on for any item makes the whole submission wait for a single approval. A node with no deliverables also waits for approval unless it has successors and all of them are human decisions. Older items with neither a check nor an explicit approval setting follow that same rule.

### Write criteria you can verify

Ask for an observable result. “List the products and the count after clearing the search” gives you something to check. Each deliverable takes up to 16 criteria. The agent supplies evidence for each in order. Flow checks the count and rejects blanks, copies of the criterion, and bare status reports such as “Done”. You decide whether the evidence supports the conclusion.

If the requirements change, open the node's **Log**, select **Edit requirements**, then **Apply to this run**. Flow returns any submission awaiting review. Earlier submissions keep their original criteria and evidence. The template stays unchanged. A blocked node still needs a retry. To edit requirements across hosts, connect to the host running the node.

### Choose a check

You can combine a check with manual approval. Flow sends you the submission for review after the check passes.

| Check | What Flow verifies |
| --- | --- |
| Local file | The file exists in the workspace and has content. You can restrict extensions or require text |
| Web link | HTTP(S) URL format and optional extension. Flow doesn't inspect the page |
| GitHub PR link | The URL has the format of a GitHub pull request. Add a GitHub PR decision to wait for a merge |
| Git Commit | One or more hashes resolve to commits in the node's repository. With allowed paths set, Flow rejects merges, commits outside the current branch, and changes outside those paths. Paths are repository-relative and include matching `.meta` files |
| GitHub Actions | Specify a repository, workflow path, and required job names. The agent submits a run URL. Flow checks the workspace's current `HEAD`, the result, and the required jobs in the same run attempt |
| Command | Supply an executable and one argument per line. The program receives the submission on standard input, including the field `value`. Exit code 0 passes |

**Use only commands you trust.** Flow runs each command directly in the node's workspace with a 30-second timeout. Agent permissions don't restrict these commands. You can't add or replace a command through **Edit requirements** during a run.

### Run tasks in parallel

All start nodes launch together. A single outlet can also lead to several nodes. For example, connect “Fix” to both “Desktop tests” and “Mobile tests”, then connect both test nodes to “Report”.

- Choose **Wait for all** on “Report” to get one report covering both results.
- Choose **Start each** to process each result as it arrives. If the previous visit is still active, the next one queues.

To correct a connection in the editor, select it and choose **Delete link**. Every node must be reachable from a start. Once a decision rules out a path, nodes that can no longer be reached count as complete.

### Give an agent additional instructions

Put requirements in **Constraints** and optional approaches in **Suggestions**. Both accept text or a skill selected by typing `/`. To encourage delegation of read-only research, rank profiles and describe their roles under **General settings → Suggested subagents**. Then enable **Encourage subagents** in the node's **Suggestions**. The lead agent decides whether to delegate. Missing suggestions don't block the run.

## Troubleshooting

At the top of **Flow task**, open **Needs action** to find nodes waiting for replies, reviews, or decisions. **Blocked** has a separate list. Select a node to see its details.

| Status | What to do |
| --- | --- |
| Awaiting reply | Answer in the node's original Paseo session. Posting in the group chat won't resume the node |
| Needs input | Respond to the tool permission request in the node's Paseo session |
| Awaiting review | Check the delivery and evidence in **Log**. Confirm or request changes |
| Awaiting decision | Open the human decision's **Log** and choose **Yes** or **No** |
| Blocked | Read the requested action. Once you've resolved the issue, select **Retry this node** and enter instructions |
| To review | The node has delivered. Open the record to mark it as read. No further approval is needed |
| Idle | If the node hasn't delivered, check whether the session finished its turn. After delivery, the workspace may be waiting for a path that could return to it |

**Retry or reset?**

- Choose **Retry this node** to continue the conversation with the profile settings from the start of the run. If the original session was archived, Flow opens a new one.
- Choose **Reset session** to start a fresh conversation or pick up a profile change. Flow archives the old session and keeps all changes in the same workspace. The new session and any nodes in this run that use the same profile and haven't started get the latest settings. **If you removed the profile from Paseo, the new session uses the settings saved for this run, including the provider and mode.** Include important decisions in your note because the new session can't see the old conversation.

**How do I reach an agent?** In **Chat**, type `@` at the start of your message and choose a node or **everyone**. A node paused for your reply receives queued messages after you answer. Search chat by keyword, author, or `#sequence`. Open **Decisions** to check recorded decisions and their sources.

**Can I add work during a run?** On the host that started the run, add nodes to the run graph or edit nodes that haven't started. Select **Apply to this run**. A newly connected node can start immediately if the run already passed its source outlet. Changes to the goal and suggested profiles under **General settings** affect only later starts.

**Where did a workspace go?** Once you've read the last delivery and the run can't return to the workspace, it becomes **To archive**. The Flow sidebar hides these workspaces by default. Workspaces you chose yourself return to **Other workspaces**. To see them in their run's group again, enable **Display options → Show workspaces to archive**. **Show background workspaces** only affects Paseo's background workspaces.

## Workspaces and hosts

### Choose a working directory

A connection tells Flow when to start a node and which deliveries it can read. The working directory determines whether two agents see the same uncommitted changes.

| Goal | Execution workspace |
| --- | --- |
| Open a separate workspace in an existing directory | **New workspace → Choose worktree**. Choose a project and a worktree. Both workspaces still see the same files |
| Let agents edit separate copies in parallel | **New workspace → New worktree**. Give each node its own new branch in a Git project |
| Work in a workspace you already have | **Existing workspace**. Choose one with a project and a valid directory |
| Test a fix in the workspace that contains it | Connect the nodes first. Choose **Existing workspace**, turn on **Relay**, then pick an upstream node on the same host |

**Creating a worktree.** Typing a name in **Source branch A** tells Flow to fetch it from `origin`. You can save the template before that branch exists. At launch, if Flow confirms the remote branch is missing, it uses `origin/master` and logs the fallback. It stops on connection errors or a missing fallback branch. To start from a local branch, use **Pick a branch**. Give **New branch B** an unused name. Check that it's still available before repeating a run.

**Using Relay.** The next node gets its own session in the earlier workspace. The sidebar shows **Relay** and the current position. Select **Run graph** to switch nodes. For nodes sharing a workspace, select **Back to chat** to open the selected session. Include the reasons behind a change in the delivery so the next agent has that context.

### Run across hosts

1. Prepare the project, code, and Agent Profile on each host. Set the node's **Execution host** before choosing a workspace and profile on that host.
2. Confirm the participants at launch. Include any host you may want to assign work to later. You can't add or remove hosts during a run.
3. Keep one Paseo client connected to all participating hosts. Each host runs its own nodes. Sync pauses during a disconnect and catches up on reconnection. **Flow doesn't sync repositories.** To test a change on another machine, have that machine check out the same commit first.

You can move a node that hasn't started to another participating host. Flow restricts this option if the node or an upstream node may have started on another host. It reassigns downstream decisions that haven't started yet.

### Share deliveries only

In **Flow library**, open **⋮ → Share deliveries** for a local, single-host run. Choose the receiving host. It gets read access to that run's delivered materials, including through agents in other flows on that host. Search **Delivery history** by keyword and open supported attachments for a preview.

One Paseo client must be connected to both hosts for transfers. Uncached files are unavailable offline. You can revoke access in the same menu. Recipients keep any copies they saved separately.

## GitHub and webhooks

Install the GitHub CLI (`gh`) and sign in on the host handling GitHub decisions or GitHub Actions checks. On the canvas, choose **Webhook** from the decision menu. Select the **Event source** based on what you're waiting for.

### Wait for an upstream pull request to merge

1. Add a deliverable to the upstream agent and set **Check** to **GitHub PR link**. Connect that node to the webhook.
2. Choose **GitHub PR** and select the deliverable under **Upstream GitHub PR link**. This mode queries GitHub directly. No receiving address is required.
3. When GitHub allows a merge, select **Merge PR** in **Log**, or enable **Auto-merge** ahead of time. Flow takes **Yes** once GitHub confirms the merge. You can connect **No** to a repair task for merge blockers. Flow waits while checks are pending.

### Wait for a specific check, comment, or custom event

- **GitHub event**. Enter the repository and PR number or URL. For checks, supply the exact check name. For comments, specify the author's login, which defaults to the repository owner. Use `/flow yes` or `/flow no` as the entire comment. To follow a particular Actions run, choose **Actions run** and enter its number or URL. Select **Check current status** to query a pending check.
- **Custom**. Enter a topic and choose the event types to receive. A successful check takes **Yes**, a failure takes **No**, and a pending check leaves the node waiting.

Once the node is waiting, open **Log** and copy the receiving address and signing secret. The listener is local to the host. For external senders, forward requests from your HTTPS endpoint to that address. Preserve the path and original request body, and set the `Host` header to the local host and port shown. For a GitHub webhook, enter the secret and select the relevant check or comment events. With `gh webhook forward`, supply the secret with `--secret`.

## Project settings

Open **Settings → Plugins → Flow → Project settings**. Settings are saved per host. Runs spanning several hosts use the settings of the host that started the run.

### Node review

Enabled by default. After 45 minutes of work without your input, Flow asks the agent to report its goal, progress, and next step. The report appears as a card in **Chat**.

The timer adds up active work across turns. It pauses during idle time, tool permission requests, and native questions. It resets when you write in the session, answer a question, or address the node in chat. An agent's review report, delivery, request to wait, or blocker report also resets it. Messages between nodes don't.

### Navigator

Off by default. Enable it to see the **Navigator** tab on the run page. The log records node status, remaining usage, and automatic actions every 30 minutes by default. The heartbeat pauses when all nodes are waiting for you, only usage limits remain, or several checks see no change.

- **Recover failed sessions.** Each host retries its own sessions only after a turn fails. For usage limits, Flow waits for the reset and can resume a session even while the heartbeat is paused. If it can't determine the reset time, it tries every 30 minutes up to 12 times. Other errors get retries after 1, 5, and 15 minutes. Flow skips idle sessions, sessions awaiting human action, and sessions that stopped more than 12 hours before you enabled Navigator.
- **Check progress.** If you choose an Agent Profile, Flow creates a separate workspace and session on the starting host. At most once per heartbeat interval, Navigator checks work against the tasks, requirements, user decisions, and available profile instructions. Flow posts concerns in chat and alerts working nodes. You still handle approvals and human decisions.
- **Read the sidebar.** **On track** includes waiting for your reply, approval, or decision. **Needs attention** indicates a retry or a reported deviation. **Blocked** means a node can't proceed, usage ran out, retries stopped, or Navigator can't check progress. The most serious status wins. The number below it counts checks. You can also enable the **Arctic tern icon**.

### Experimental features

Both features are off by default and may change.

**Path claims** help when multiple agents need to edit the same files. Agents claim repository files or directories before editing. The first claimant gets access. Others queue and receive a notification when their turn comes. Once another node queues, the holder has up to one more hour by default. Delivered commits may touch only claimed paths, with no uncommitted changes left in them. Delivery releases the claim.

**Git LFS support** counts LFS changes separately. Select the LFS indicator above the composer to see file counts and net size changes in **Flow changes**. The sidebar shows the changed LFS file count as `B: N`. Line counts use Paseo's comparison base and exclude LFS files. **Node changes** covers only that node's claims, uncommitted changes under them, and commits reported in its deliveries.

With both features on, Flow tries to lock LFS files under claimed paths and unlocks them on release. It locks up to 400 LFS files per node. Files beyond that limit aren't locked.

## Data and permissions

### Local storage

Each host stores templates, runs, chat, decisions, delivery records, copies of delivered files, Navigator logs, profile settings used by runs (including system prompts), and webhook signing secrets in `flow-workbench` under its Paseo home. Unsaved drafts and sidebar display preferences stay on the current device.

Participating hosts use Paseo connections to copy the run graph, state, chat, decisions, and delivery records. Reading a file delivered on another host copies that file. For access outside the run, see [Share deliveries only](#share-deliveries-only).

**Clear cache permanently deletes templates and run history.** This action under **Settings → Plugins → Flow → Flow data** also deletes chat, delivery records, file copies, and Navigator logs on the named host. Signing secrets remain.

You can't clear the cache while an open run still needs this host. If a multi-host run no longer needs this host, clearing the cache deletes its local copy and removes this host from the run, even if other hosts are still working. Sync won't restore the copy while the host retains the record that it left the run.

### What agent providers receive

- Tasks, delivery requirements, decisions, and chat messages, plus delivery records, file excerpts, and materials shared from other hosts that an agent or authorized child session retrieves. A run status query can return pending questions across the run, up to 4,000 characters each.
- While waiting for an upstream PR to merge, Flow asks the agent that delivered the PR to subscribe via Paseo. Subsequent comments and check results reach that session.
- With a profile selected for Navigator, checks send the flow goal, status and workspace paths of active nodes, and recent output from up to eight sessions on the starting host. Each excerpt includes up to three messages per session, at most 1,200 characters each. Navigator can also query tasks, chat, decisions, deliveries, shared materials, and pending questions. With Paseo tools enabled, it can inspect node session prompts and history.

### Who can act

On Paseo 0.23, interface actions use the current account's permissions. Navigator, scheduled checks, webhooks, and nodes dispatched after a request returns or an agent delivers use the plugin service account.

Flow provides tools and a short system prompt to node sessions, authorized child sessions, and Navigator. Child sessions get read-only Flow tools. Navigator can also report findings. The host, provider, and selected profile govern terminal, file, and third-party tool access. Navigator may use Git to inspect changes in node workspaces.

### What happens on the host

- **Node review** is on by default, even with Navigator off. When a review is due, Flow checks the time of the last user message. If it falls within the review interval or Paseo provides no timestamp, Flow reads the node's session history in pages on the execution host. It uses only message types, IDs, and timestamps to identify your last input. This check doesn't send the conversation history to the provider.
- **Workspaces and Git.** Flow creates Paseo workspaces and agents. Depending on the task, it fetches branches, creates branches and worktrees, and reads Git status, diffs, and commits. LFS support also reads workspaces shown in the sidebar or composer. With claims enabled as well, Flow runs `git lfs lock` and `git lfs unlock`.
- **Ending a run.** Flow archives the run's sessions and the workspaces it created. Workspaces you chose to reuse stay in place. Paseo removes worktree directories created for archived workspaces and keeps the branches. From Paseo 0.22, uncommitted worktree changes prevent archival. Flow retries every minute.
- **Cleanup after a merge.** If you enable **Clean up the local worktree after the PR merges**, Flow attempts to remove the clean worktree and delete its local task branch when the workspace matches the merged commit.
- **GitHub and webhooks.** Flow uses `gh` to read PRs, checks, and unresolved review threads. It requests a merge only when you enable auto-merge or select **Merge PR**. To receive external events, Flow listens on `127.0.0.1` and verifies HMAC-SHA256 signatures with a secret for each source. On a host with a signing secret, the listener starts when the plugin starts.
- **Command checks.** Flow uses host permissions to run commands from the template. Inspect executables and arguments before running a template from someone else.

## Agent tools

The interface follows Paseo's language and supports English and Simplified Chinese. The task instructions and reminders that Flow generates for agents are currently in Chinese. Agents call these tools from their sessions. You can manage the run in the interface.

| Purpose | Tools |
| --- | --- |
| Check status, goals, and connections | `flow_status`, `flow_read_overview`, `flow_read_graph` |
| Look up a task, constraints, suggestions, and deliverables | `flow_read_node` |
| Find messages, decisions, and original quotes | `flow_read_chat`, `flow_read_decisions` |
| List direct inputs and fetch a receipt by its `key` | `flow_read_inputs` |
| Browse past deliveries, search materials, and read verified copies or excerpts by `fileRef` | `flow_read_delivery`, `flow_read_search`, `flow_read_file` |
| Post in chat, wait for your reply, or report a blocker | `flow_message`, `flow_wait`, `flow_block` |
| Submit work or answer a mention, respond to a node review, or claim paths | `flow_finish`, `flow_review`, `flow_declare` |
| Submit a Navigator report | `flow_navigator_report` |

Reading materials with these tools leaves your read status unchanged. Git files are tied to a commit and path. Flow stores other ordinary files by content digest. When only an LFS pointer is available, Flow reports that the original is missing.

## Roadmap

**Autopilot** is a proposed feature for long runs. An agent would use the overall goal and its confidence in each decision to review deliveries and choose branches on your behalf.

## License

[MIT](LICENSE)
