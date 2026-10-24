---
name: setup
description: Set up Agent Town, the local pixel city of your git worktrees and Claude Code sessions. Use when the user asks to set up, configure or personalize Agent Town, add repos to their town, connect or import their todos into it, or turn on its live status hooks.
---

# Set up Agent Town

Agent Town is a local web page that draws each git worktree as a citizen in a small city and each todo as a construction site. All data stays on the user's machine in `~/.agent-town/`. Never write user data into the plugin or repo folder.

Run the CLI with:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/agent-town.js" <command>
```

Below, `agent-town` means that command. Work through the steps in order, keep each question short, and skip any step the user declines. Every step is optional except the first.

## 1. Open the town

Run `agent-town --no-open` in the background if `agent-town scan` shows no running server, then run `agent-town` (it reuses the running server and opens the browser). It works with zero setup: it finds the current repo and repos from recent Claude Code sessions. Tell the user the URL.

## 2. Grow the town (repos)

Run `agent-town scan --json`. It returns `watching` (already shown) and `candidates` (git repos found one level under ~/code, ~/Developer, ~/projects, ~/src and similar folders).

If there are candidates, ask which to add with a multi-select question listing repo folder names (up to 4 options, best guesses first; the user can type others). Add the chosen ones:

```bash
agent-town config add <path> [<path> ...]
```

## 3. Break ground (todos)

Ask where their todos live. Offer: **Type them in directly** (recommended default), Notion, Linear, Things, or a file.

- **Type them in directly:** nothing to import. Tell them about the "Add a todo" box in the side panel and `/agent-town:town add <title> @repo due:YYYY-MM-DD`. Their list is the plain checklist `~/.agent-town/TODO.md`, which they can edit in any editor. Offer to add a first few now: ask for them, then run `agent-town todos add "<title>" @<repo>` for each.
- **A file:** ask for the path to their markdown checklist (`- [ ] item` lines) and run `agent-town config set todosFile <path>`. Agent Town reads it live and checks items off in place.
- **Notion, Linear, Things or another app:** use whatever connector or tool you have for it (an MCP connector for Notion or Linear; for Things on macOS, `osascript` reading the Today and Anytime lists). If no connector is available, say so and fall back to typing them in directly. Fetch only open items assigned to the user, at most 50. Map each to:

  ```json
  {"id": "<stable id from the source>", "title": "<short title>", "area": "<repo name it relates to, or null>", "due": "YYYY-MM-DD or null", "done": false, "source": "notion", "link": "<url or null>"}
  ```

  Set `area` to a watched repo's folder name only when the item clearly belongs to that project. Leave it null for everything else, including non-code tasks; those become the user's personal todos. Write the array to a temp file and run `agent-town todos import <file>`; this replaces earlier items from that same source only. Then remember the source so `/agent-town:town refresh` can repeat it:

  ```bash
  agent-town config set todoSource '{"type":"notion","hint":"<database name, filter or query you used>"}'
  ```

## 4. Wake the town (live hooks, opt-in)

Explain before asking, in plain words:

> Agent Town can light citizens up the moment Claude starts working, needs your input, or finishes. The plugin includes small hooks that run on session start, prompt submit, after each tool call, notifications, and stop. Each hook sends only the event name and the folder path to the Agent Town server on 127.0.0.1. Nothing leaves your machine, and the hooks do nothing until you turn them on. You can turn them off anytime with `agent-town hooks off`.

Ask yes or no. Only on yes, run `agent-town hooks on`. Never turn hooks on without an explicit yes.

## 5. Optional extras

Mention briefly, and only act if asked:

- **Take it with you:** phone access over Tailscale; see the "Take it with you" quest on the page.
- **Morning routine:** `agent-town autostart on` starts the town at login. For a daily todo refresh, they can schedule `claude -p "/agent-town:town refresh"`.

Finish with a two-line summary of what was set up and the town URL.
