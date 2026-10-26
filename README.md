# Agent Town

A tiny pixel-art city where every git worktree is a little citizen walking the sidewalks, and every Claude Code session working in one is the robot sidekick floating at their shoulder. Repo todos are construction sites that turn into buildings when you finish them; everyday errands are sprouts in your gardens that leave grass behind.

<!-- TODO: replace with a GIF or screenshot. `npx agent-town --demo` gives you fake data that's safe to capture. -->
![Agent Town screenshot](docs/screenshot.png)

Each repo gets its own neighborhood. Citizens wear their district's color and show what they're up to in a speech bubble:

| Bubble | Status    | Meaning                                                     |
| ------ | --------- | ----------------------------------------------------------- |
| ?      | Needs you | Claude Code is waiting for your input (live hooks)          |
| ⚡      | Working   | Claude Code is working in this worktree right now           |
| PR     | PR open   | The branch has an open pull request                         |
| ✓      | Shipped   | The branch's pull request was merged                        |
| …      | Idle      | Activity in the last 3 days                                 |
| z      | Snoozing  | Nothing for 3+ days                                         |

While Claude Code is busy in a worktree (Working or Needs you), a little robot sidekick floats beside that citizen. Its antenna glows green while Claude works and blinks orange when it's waiting on you.

Switch the skyline between San Francisco, New York, Los Angeles and Tokyo with the toggle in the top right. **Pixels** switches the chunky pixel-art look on or off; labels and bubbles stay sharp either way.

### Look around in 3D

Click a building to fly into it in 3D. Drag to orbit, Shift-drag to pan, scroll to zoom. It then opens like a dollhouse, floor by floor (**Outside / Inside** switches back):

- **Floors are teams**, picked from branch names: `feat/` Product Eng, `fix/` Bug Squad, `design/` Design Studio, `marketing/` Marketing, `docs/` Docs & Writing, `chore/`/`ci/` Ops & Infra, `perf/`/`refactor/` Platform, `test/` QA Lab, `try/`/`spike/` R&D Lab. Citizens sit at their desks with their status bubble.
- The biggest office in a repo's neighborhood is its **HQ**: lobby on 1F, one team per floor above, overflow in annexes.
- A **repo category** with 3 or more citizens gets a floor of its own, ahead of the teams (see below).
- Small buildings are **cafés** (idle citizens take a break there) and **lounges** (snoozing ones nap). Citizens who need you wait at the **HQ reception**.

Click a floor (or press ↑/↓) to zoom in, a citizen for their card, empty ground in a neighborhood to see its teams and buildings, or **3D** in the toolbar for the whole town. Esc steps back out.

## Usage

```bash
npx agent-town
```

The town runs in the background, so you get your terminal back right away and can close it. Close the town with `agent-town stop` or the **Close town** button on the page. Your data is kept either way. Use `--foreground` to keep it attached to the terminal instead.

The first run needs no setup. Agent Town looks at the current repo and the repos you've used Claude Code in over the last three weeks, then opens a local page. If it finds nothing, you get a sample town, clearly labelled, and the quest board tells you the next step.

Watch specific repos, or a folder full of them:

```bash
npx agent-town ~/code/api ~/code/web
npx agent-town ~/code
npx agent-town --demo        # fake data, safe for screenshots
```

After the first run, the town opens instantly from what it saw last time and refreshes in place ("updating…"). On the very first run, a loading screen shows the bus driving a route past one building per repo, stopping as each repo loads and letting a couple of citizens off; then it fades into the town. Add `?intro` to the town's URL (or use View → Replay Loading Screen in the Mac app) to see it again.

The page updates live: citizens arrive when you `git worktree add` and leave when you remove one.

### Its own window

So the town doesn't get lost among your browser tabs:

- **macOS:** `agent-town app install` builds **Agent Town.app** (a small native window, about 100 lines of Swift, compiled on your Mac with Apple's command line tools) and puts it in Applications. Opening it starts the town; quitting it closes the town. Keep it in the Dock. Remove it with `agent-town app uninstall`. If you ran it through `npx`, it first installs Agent Town for good (`npm i -g`) so the app doesn't depend on the npx cache. Updates reach the app on their own; run `app install` again only to pick up changes to the app window itself (like the **Check for Updates…** menu item).
- **Any browser:** the page can be installed as an app. In Chrome or Edge choose **Install** from the address bar or menu; in Safari choose **File → Add to Dock**.

### Updating

The town checks for a newer version once a day. When there is one, a banner says so; press **Update** and it installs and restarts itself in place (your data is untouched). In the Mac app there's also **Agent Town → Check for Updates…**, and anywhere there's **Check for updates** at the bottom of the side panel. From a terminal:

```bash
agent-town update           # install the latest and restart the town
agent-town update --check   # just look
```

How it updates depends on how you installed it:

| Installed with           | Checks                       | Update does                                          |
| ------------------------ | ---------------------------- | ---------------------------------------------------- |
| `git clone`              | the repo's default branch    | fast-forwards your clone (never over local changes)  |
| `npm i -g agent-town`    | the npm registry             | `npm i -g agent-town@latest`                         |
| `npx agent-town`         | the npm registry             | tells you to run `npx agent-town@latest`             |
| the Claude Code plugin   | the npm registry             | tells you to run `claude plugin update`              |

If you pull a clone yourself, the page notices the new code and offers a **Restart**. On a branch other than the default one, updates stay quiet. Turn checks off with `agent-town config set checkUpdates off`.

### Categories inside a repo

In a monorepo, one repo holds many projects. Give a repo its own categories (the product areas inside it) and the town shows which one each branch is working on:

```bash
agent-town category add tempohq-node Billing --path packages/billing --path apps/billing-ui
agent-town category add tempohq-node Auth --path packages/auth --keyword login --keyword sso
agent-town category                 # list them
agent-town category remove tempohq-node Auth
```

- **How a branch is matched:** by the files it changes compared with the repo's main branch (`origin/HEAD`, else `main`/`master`), including uncommitted edits. The category with the most changed files wins. A branch that changes none of the listed folders yet (a brand-new one, say) is matched by a keyword at the start of a word in its name: `feat/billing-retry` → Billing. Keywords default to the category name. A branch that matches nothing gets no category.
- **On citizens:** a small diamond in the category's color on the citizen's shoulder, the category next to their name tag, and a line in their card (with "by folder" or "by branch name").
- **In the building:** a category with 3 or more citizens gets its own floor in the repo's HQ, so a `fix/` branch in Billing sits on the Billing floor. Smaller categories get a **section** on their team floor: their desks sit together on a strip of floor in the category's color, with its name, and the floor list shows them (`3F Product Eng · Auth, Reports`). Category floors have no sections. Change the threshold with `agent-town config set categoryFloorMin 4`.
- **Todos:** tag a todo `@tempohq-node/Billing` (any case). It's a construction site in that repo's neighborhood with a Billing chip, and a Billing citizen comes to build it when there is one. **Add a todo** has a chip for each repo category.

The repo is matched by its folder name. Repos without categories work as before and don't run the extra `git diff`. Folder lists and keywords stay in `config.json`; the page only gets the names.

### Parked tabs

Copy a link, click anywhere on the town, and press **⌘V** (Ctrl+V). Add an optional note ("why I saved this") and pick a neighborhood. The tab goes on that neighborhood's library shelf, or on the General library's.

- Click a library, or use the side panel, to open a tab (new browser tab), move it, or press ✓ when you're done. That archives it and takes it out of town.
- Drag a tab from the panel onto any neighborhood to move it there.
- Shelves hold about 15. Past that, crates spill onto the sidewalk as a gentle nudge to clear some.
- When you park a tab, the town fetches that page's title and icon once. Turn that off with `"fetchLinkMeta": false` in `~/.agent-town/config.json`, and it shows the hostname instead.

### Todos

Todos come in two sizes, and the town draws them differently.

**Errands** are todos without a repo: calls, chores, a dentist appointment. Each one is a **sprout** in a garden. Gardens are your categories (Home, Health, Admin, Learning, Social by default), plus **Personal** for anything untagged. Tag an errand with a category the same way you'd tag a repo: `@Home`. A tag that's neither a repo nor a category goes to Personal; nothing is guessed. When you finish an errand, the sprout leaves the map and leaves **grass** behind in that garden. Grass never goes away. It fills a garden four tufts at a time, then flowers open in the garden's color, so a busy garden turns into a meadow. Reopen an errand and its grass goes back.

**Repo todos** (tagged `@my-app`) are construction sites in that repo's neighborhood. Mark one done and the site becomes a finished building for a week. When a repo todo matches a worktree (similar branch name, or otherwise someone active in that repo), that citizen walks over and helps build.

Overdue todos of either kind get a flashing cone. Change your categories with `agent-town config set categories Home,Health,Pets`. Names are one word each, up to 12; if a category and a repo share a name, the repo wins.

Every finished todo is kept in `~/.agent-town/completions.json`, even after it leaves your list. A box you tick in an editor, the CLI, or an import counts too, and counting runs again on every refresh without double-counting. The first time you run this version, todos that were already done are added as well, marked `backfilled`. The grass comes from this file, not from your todo list.

Add todos however you like:

- Type into **Add a todo** in the side panel.
- `agent-town todos add Fix login @my-app due:2026-11-01`
- Edit `~/.agent-town/TODO.md` in any editor. It's a plain checklist (`- [ ] item due:YYYY-MM-DD`, add `@Home`-style categories or `@repo` if it belongs to one).
- Import from Notion, Linear, Things and more with the Claude Code plugin (below).

### Quests

The quest board in the corner replaces a setup wizard. Each quest unlocks something in town:

| Quest            | What it does                                       | Unlocks          |
| ---------------- | -------------------------------------------------- | ---------------- |
| Grow your town   | Add your repos                                     | Hot-air balloon  |
| Clear your tabs  | Park 5 tabs in your town                           | A bookmobile     |
| Break ground     | Add or connect todos                               | A crane over a repo todo |
| Wake the town    | Turn on live status hooks                          | Glowing lamps    |
| Take it with you | Open the town on your phone over Tailscale         | A blimp          |
| Morning routine  | Start at login, optional daily todo refresh        | Sunrise          |

### Commands

```text
agent-town [dir ...]             open the town (starts it in the background if needed)
agent-town stop                  close the town
agent-town scan                  repos being watched, and others found in ~/code, ~/Developer, ...
agent-town config add <dir ...>  watch more repos
agent-town config set city tokyo
agent-town config set checkUpdates off   no daily update check
agent-town todos add <title> [@repo|@category] [due:YYYY-MM-DD]
agent-town config set categories Home,Health,Pets   your errand gardens
agent-town category add <repo> <Name> [--path <folder>]... [--keyword <word>]...   areas inside a repo
agent-town category remove <repo> <Name>
agent-town todos import <file>   replace todos from one source with a JSON array
agent-town hooks on|off          live status from Claude Code (needs the plugin)
agent-town autostart on|off      start quietly at login (macOS, Linux, Windows)
agent-town app install           (macOS) Agent Town.app with its own window and Dock icon
agent-town update [--check]      get the latest version and restart the town
```

| Flag         | Default | Description                                    |
| ------------ | ------- | ---------------------------------------------- |
| `--demo`     | off     | Use fake sample data                           |
| `--port <n>` | `4747`  | Port to listen on; tries the next one if taken |
| `--no-open`  | off     | Don't open a browser tab                       |

Up to six repos each get their own district, with the biggest repo getting the biggest one. With more than six, the five biggest keep their districts and the rest share the last one. At most 120 worktrees are drawn (busiest first); change it with `agent-town config set maxWorktrees 200`.

## Claude Code plugin

This repo is also a Claude Code plugin marketplace:

```bash
claude plugin marketplace add <path to this repo>
claude plugin install agent-town@agent-town
```

You get:

- `/agent-town:setup`: picks repos, connects your todos (typed, a file, or Notion, Linear, Things through your connectors), and offers live hooks.
- `/agent-town:town`: opens the town. `/agent-town:town add <todo>` adds a todo. `/agent-town:town refresh` re-imports from your todo source.
- **Live hooks (opt-in):** small hooks on session start, prompt submit, tool use, notifications and stop. They do nothing until you run `agent-town hooks on` (setup explains and asks first). When on, each one sends only the event name and folder path to `127.0.0.1`. Turn them off with `agent-town hooks off`.

## Your data

Everything personal lives in `~/.agent-town/` (or `$AGENT_TOWN_HOME`), never in the package:

| File          | What                                                   |
| ------------- | ------------------------------------------------------ |
| `config.json` | Repos to watch, city, enabled sources, allowed hosts, update checks, errand categories, repo categories (`repoCategories`, `categoryFloorMin`) |
| `links.json`  | Parked tabs: `[{id, url, title, note, neighborhood, savedAt, archived}]` |
| `todos.json`  | Imported todos: `[{id, title, area, due, done, source, link}]` |
| `TODO.md`     | Todos you typed, as a checklist                        |
| `completions.json` | Every todo you finished (`{entries: [{todoId, title, area, source, at, undoneAt?}]}`); grass grows from it |
| `state.json`  | Quest progress                                         |
| `snapshot.json` | Last worktree state, for instant startup             |

## Where the data comes from

- **Worktrees:** `git worktree list --porcelain`. Branch names become citizen names.
- **Repo categories (only for repos you gave categories):** `git merge-base` and `git diff --name-only` per worktree, compared with the repo's main branch. The committed part is cached until the branch or main moves.
- **Last activity:** the newest of the last commit time and the latest Claude Code activity.
- **Pull requests (optional):** if the [GitHub CLI](https://cli.github.com) is signed in, `gh pr list` finds each branch's PR. Without it you just don't get PR bubbles, and the panel says how to turn them on.
- **Claude Code activity (optional):** modification times of the session files in `~/.claude/projects/`, plus live hook events if you turned them on. Set `CLAUDE_CONFIG_DIR` if your Claude config lives somewhere else.

## Privacy

Everything stays on your machine.

- The server listens on `127.0.0.1` only and refuses requests addressed to any other hostname, unless you add one yourself (for Tailscale).
- Changes need a custom header, so other websites can't write to your town.
- No analytics, no telemetry, no CDN: the page and its pixel font ship with the package.
- The only network calls are `gh pr list` to your own GitHub account (only if you already use `gh`), one fetch of a tab's title and icon from that tab's own site when you park it (turn off with `fetchLinkMeta`), and the daily update check (turn off with `checkUpdates`). Icons are stored locally, so viewing the town loads nothing from other sites.
- The update check is one plain request a day: a `git fetch` from where you cloned it, or asking registry.npmjs.org for the latest version number. It sends no ID and nothing about you or your repos. Installing an update only happens when you press **Update** or run `agent-town update`, and only from the computer the town runs on.
- Claude Code transcripts are never opened. Agent Town only looks at file timestamps and folder names.

## Requirements

- Node.js 18+, git 2.31+. No dependencies.
- Optional: `gh`, Claude Code, Tailscale.

## Development

```bash
npm run demo        # fake data
npm start           # current repo
npm test
```

Icons are drawn as pixel art by `node tools/make-icons.js` (then `iconutil -c icns mac/AppIcon.iconset -o mac/AppIcon.icns`). The whole city is one HTML file with a canvas, `public/index.html`, with no build step. The CLI is in `bin/`, data collection and the server are in `lib/`, and the plugin is `.claude-plugin/`, `commands/`, `skills/` and `hooks/`.

## License

MIT. The bundled Silkscreen pixel font is under the SIL Open Font License; see `public/fonts/OFL.txt`.
