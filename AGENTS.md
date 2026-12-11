# AGENTS.md — working rules for this repo

Multiple agents work this repo in parallel, in one shared working tree. These rules exist because breaking them has repeatedly wasted time.

## Building and testing

- **Do NOT run `pnpm build`, `pnpm test:e2e`, `pnpm test:screens`, `pnpm test:realtime`, or start a dev server / `wrangler dev`** unless your task explicitly assigns it. The orchestrator runs the single integration gate once all writers stop.
- Concurrent builds collide on Vite's build lock (`another Vite build process…`), and a build rewrites `.svelte-kit/cloudflare/` — which breaks any `wrangler dev` watching that directory (this has caused false test failures).
- Verify your own work with:
  - `pnpm exec svelte-check --tsconfig ./tsconfig.json` (no `svelte-kit sync`, no build)
  - the Svelte MCP `svelte-autofixer` on every `.svelte` you edit
  - `pnpm exec prettier --write <your files>` and `pnpm exec eslint <your files>`

## Ports

- Use only the port named in your brief. **Never assume 4173** — that is the integration-test port. A dev server may hold 4180; bind it to **localhost only** (`--port 4180`, no `--ip 0.0.0.0`) — it does not need to be reachable from the LAN.
- Stop any server you start, and leave no `workerd` behind.

## Killing processes — never `pgrep -f` your own pattern

- `pgrep -f '<text>'` matches the shell running your command (its command line contains that text). Waiting on such a pattern **hangs forever**; killing it kills your own shell. This has happened repeatedly.
- Kill by **port** or **exact name**:
  - `lsof -ti:4173 | xargs -r kill`
  - `pgrep -x workerd | xargs -r kill -9`
  - `pkill -P <pid>` then `kill <pid>` to take a tree down
- Never use `pkill -f` / `killall` with a broad name — it can kill the agent process itself.

## Git

- **Do not commit** unless your task says so. Do not run `git add -A` — other agents' in-flight edits share this tree (an `add -A` has already swallowed another lane's work).
- Do not rewrite history, switch branches, or delete branches.

## Scope

- Touch only the files your brief names. If you must change a shared file, say so in your report.
