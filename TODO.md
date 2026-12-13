# TODO / deferred

## WAF rate-limit rule on `/api/cards*` — DONE (created 2026-12-13)

Live on zone `moriarty-media.uk` (`4d5db35c43396f5dff6089a7f1c66bc6`) via the
Rulesets API — ruleset `a8f682d2934346f892c999709102483f`, rule
`0e3b4687e1664fa9b27d8f6fe5855421`:

- expression: `starts_with(http.request.uri.path, "/api/cards")`
- 120 requests / **10 seconds**, counted by `cf.colo.id` + `ip.src`
- action: Block, **10s** mitigation

**The zone's plan only permits a 10-second period and a 10-second mitigation**
(the API rejects anything else: "not entitled to use the period 60" /
"mitigation timeout different from 10"), so the intended "120/min, 60s block"
was not expressible. At 120 req/10s the rule stops a crude flood (it caps one IP
at ~12 req/s sustained) but is not a fine-grained limiter; the code-level bounds
(bisection capped at 20 probes/request, 10s fetch timeouts, 24h negative-cache)
remain the primary protection. Revisit if the zone ever moves to a plan with
60-second periods.

Verified live: a 200-request burst at concurrency 20 → 150 × `200`, then
50 × `429`; a single request 15 s later (past the mitigation) → `200`.

Why it exists: Worker egress shares Cloudflare IPs, and a burst above
YGOProDeck's ~20 req/s limit triggers a **1-hour IP ban** that would also break
the nightly card-data cron for every user. The floor has to clear a large room
load: `/api/cards` rejects more than 500 ids per request, so the client fetches
a pool in ≤500-id GETs — a 15k cube is ~30 requests in one burst from one IP.

To recreate/change it: `CF_WAF_API_TOKEN` (Zone → WAF → Edit) in `.env` — **not**
`CLOUDFLARE_API_TOKEN`, which wrangler would pick up and which would then break
every other wrangler command — then
`PUT /zones/<zone>/rulesets/phases/http_ratelimit/entrypoint` with
`characteristics: ["cf.colo.id", "ip.src"]` — `cf.colo.id` is **mandatory**
(counting is per-colocation). A WAF-scoped token cannot `GET /zones`, so address
the zone by its known id.

## Other deferred items

- Turnstile token **replay rejection** is enforced by Cloudflare (single-use
  tokens); the success path is verified live, an explicit replay demo is not needed.
- Local `data/card-images/` (~2 GB) is intentionally kept; it is regenerable via
  `scripts/seed-images.mjs`.
