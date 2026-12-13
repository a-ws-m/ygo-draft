# AGENTS.md — working rules for this repo

Multiple agents work this repo in parallel, in one shared working tree. These rules exist because breaking them has repeatedly wasted time.

## Building and testing

- **Do NOT run `pnpm build`, `pnpm test:e2e`, `pnpm test:screens`, `pnpm test:realtime`, or start a dev server / `wrangler dev`** unless your task explicitly assigns it. The orchestrator runs the single integration gate once all writers stop.
- Concurrent builds collide on Vite's build lock (`another Vite build process…`), and a build rewrites `.svelte-kit/cloudflare/` — which breaks any `wrangler dev` watching that directory (this has caused false test failures).
- Verify your own work with:
  - `pnpm exec svelte-check --tsconfig ./tsconfig.json` (no `svelte-kit sync`, no build)
  - the Svelte MCP `svelte-autofixer` on every `.svelte` you edit
  - `pnpm exec prettier --write <your files>` and `pnpm exec eslint <your files>`

- **`pnpm build` is cheap (~5 s) and catches errors `svelte-check` cannot** — notably SvelteKit's prerender guards (e.g. `url_search_unavailable_prerender`, thrown when a prerendered page reads `url.searchParams`). Run it whenever your change touches routing, prerendering, or the Worker, and treat a build failure as blocking. Only one build at a time: if you see "another Vite build process", wait and retry; never build while a dev server is serving the same `.svelte-kit/cloudflare`.
- **Tests must not scrape YGOProDeck.** It asks to be fetched once, not repeatedly, and exceeding 20 req/s gets the IP blocked for an hour. Every regularly-run test seeds its own `cards` rows locally (see `seedLocalDb` in `scripts/draft-realtime-e2e.mjs`) and uses only those ids — `/api/cards` reaches upstream only for ids that are _not_ already in the table, so an unseeded id in a test is a bug. Image fetches (`CARD_IMAGES`) are enqueued only by the daily cron, never by a test path.
- `scripts/draft-realtime-e2e.mjs` clears any stale listener on its own port at startup, so a run killed at the shell level no longer poisons the next one.

## Secrets and `.env`

- **wrangler reads `.env`.** A `CLOUDFLARE_API_TOKEN` there **overrides the machine's OAuth login**, so it must then carry every scope the command needs — a narrowly-scoped token silently breaks `wrangler d1`, `deploy`, `secret put`, etc. with `7403: the given account is not valid or is not authorized to access this service`. Our WAF-only token is therefore stored as **`CF_WAF_API_TOKEN`** (read it explicitly when calling the Rulesets API); never name it `CLOUDFLARE_API_TOKEN` unless it is a full-scope deploy token.
- Quick diagnosis: if `wrangler whoami` cannot list accounts, move `.env` aside and retry — if it then works, a token in `.env` is shadowing the login.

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
