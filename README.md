# Agent Town

A tiny brick-style pixel city where every git worktree, and every Claude Code session working in one, is a little citizen walking the sidewalks.

<!-- TODO: replace with a GIF or screenshot. `npx agent-town --demo` gives you fake data that's safe to capture. -->
![Agent Town screenshot](docs/screenshot.png)

Each repo gets its own neighborhood. Citizens wear their district's color and show what they're up to in a speech bubble:

| Bubble | Status   | Meaning                                                   |
| ------ | -------- | --------------------------------------------------------- |
| ⚡      | Working  | Claude Code wrote to this worktree's session in the last 2 minutes |
| PR     | PR open  | The branch has an open pull request                       |
| ✓      | Shipped  | The branch's pull request was merged                      |
| …      | Idle     | Activity in the last 3 days                               |
| z      | Snoozing | Nothing for 3+ days                                       |

Switch the skyline between San Francisco, New York, Los Angeles and Tokyo with the toggle in the top right.

## Usage

Run it inside any git repo:

```bash
npx agent-town
```

A local page opens in your browser. It checks for changes every 12 seconds, so citizens show up when you `git worktree add` and leave when you remove a worktree.

Watch several repos at once, or point it at a folder full of repos:

```bash
npx agent-town ~/code/api ~/code/web
npx agent-town ~/code
```

To try it without your own data (handy for screenshots):

```bash
npx agent-town --demo
```

### Options

| Flag         | Default | Description                                      |
| ------------ | ------- | ------------------------------------------------ |
| `--demo`     | off     | Use fake sample data                             |
| `--port <n>` | `4747`  | Port to listen on; tries the next one if taken   |
| `--no-open`  | off     | Don't open a browser tab                         |

Up to six repos each get their own district, with the biggest repo getting the biggest one. With more than six, the five biggest keep their districts and the rest share the last one.

## Where the data comes from

- **Worktrees:** `git worktree list --porcelain` for each repo. Branch names become citizen names.
- **Last activity:** the newest of the worktree's last commit time and its latest Claude Code activity.
- **Pull requests (optional):** if the [GitHub CLI](https://cli.github.com) is installed and signed in, `gh pr list` finds the PR for each branch. Without `gh`, everything else still works.
- **Claude Code activity (optional):** Claude Code keeps session transcripts in `~/.claude/projects/<folder named after the worktree path>/*.jsonl`. Agent Town only reads the files' modification times, never their contents. Set `CLAUDE_CONFIG_DIR` if your Claude config lives somewhere else.

## Privacy

Everything stays on your machine.

- The server listens on `127.0.0.1` only and refuses requests addressed to any other hostname.
- No analytics, no telemetry, and no CDN: the page and its pixel font are served from the package itself.
- The only network call is `gh pr list` to your own GitHub account, and only if you already use `gh`.
- Transcript contents are never read. Agent Town only looks at file timestamps.

## Requirements

- Node.js 18+
- git 2.31+
- Optional: `gh` (GitHub CLI), Claude Code

No dependencies.

## Development

```bash
git clone <this repo> && cd agent-town
npm run demo        # fake data
npm start           # current repo
npm test
```

The whole city is one HTML file with a canvas, `public/index.html`, with no build step. The CLI is in `bin/`, and data collection and the server are in `lib/`.

## License

MIT. The bundled Silkscreen pixel font is under the SIL Open Font License; see `public/fonts/OFL.txt`.
