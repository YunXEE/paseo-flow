**Draw an agent workflow on a canvas and run it across multiple Paseo hosts.**

## Design philosophy

In a long development process, decisions are scattered across many steps. An agent does a little work, then you have to make another decision. Flow lets you make those decisions up front. You plan the work and draw the graph. Agents follow it and pause for you at the reviews and decisions you set.

Flow can turn well-defined tasks or recurring development and maintenance work into an automated pipeline that needs little or no human intervention. It can't work miracles. If you start with a wish alone, Flow won't improve your odds of success.

## ✔️ What Flow can do for you

Flow works well for development with a clear goal and a plan, even a rough one, and for recurring development and maintenance.

- Assign tasks to different agents, workspaces, and hosts
- Check each delivery against its acceptance criteria
- Wait for a pull request or check result before continuing
- Show everything that needs your attention in one place

## ❌ What Flow can't do

Flow is a poor fit for rapid prototyping, work that needs frequent back-and-forth with a person, or tasks one agent can handle alone. It won't decide what's right for you or start runs on a schedule.

## Usage tips

For now, it's best to write the plan yourself. Agents drafting plans often avoid making judgment calls, struggle to tell good choices from bad ones, and get so caught up in rules that the plan is hard to use. You can ask an agent for a first draft in JSON. Then add your own judgment in **Constraints**, **Suggestions**, and **Task** to cut down on unnecessary precautions.

## Experimental features

Both are off by default. You can enable them in the plugin settings.

- **Path claims** let nodes reserve the paths they intend to change to reduce conflicts.
- **Git LFS support** tracks changes to LFS files separately and can lock them while their paths are claimed.

[User guide](https://github.com/YunXEE/paseo-flow/blob/main/README.md)
