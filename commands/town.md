---
description: Open Agent Town, add a todo, or refresh todos from your connected source
argument-hint: "[add <todo> [@repo] [due:YYYY-MM-DD] | refresh]"
allowed-tools: Bash(node:*)
---

Agent Town's CLI is `node "${CLAUDE_PLUGIN_ROOT}/bin/agent-town.js"` (called `agent-town` below). User data lives only in `~/.agent-town/`.

Arguments: $ARGUMENTS

- **No arguments:** run `agent-town` to open the town; it reuses a running server or starts one. If it starts a new server, run it in the background so it keeps running. Reply with the URL in one line.
- **`add …`:** run `agent-town todos add <the rest of the arguments>`, keeping `@repo` and `due:YYYY-MM-DD` tokens as given. Confirm in one line; the page updates by itself.
- **`refresh`:** run `agent-town config` and read `todoSource`.
  - If it is null or `"typed"`, say todos are typed in directly, so there is nothing to refresh.
  - Otherwise fetch open items again from that source with the matching connector, the same way the `setup` skill describes. Write them as a JSON array to a temp file and run `agent-town todos import <file>`. Report how many were imported.
  - If the connector isn't available, say so and stop.

Then make sure the town is open: run `agent-town --no-open` so a server is running.
