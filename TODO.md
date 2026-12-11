# TODO / deferred

## WAF rate-limit rule on `/api/cards*`

Per-IP throttle for the one public endpoint that reaches out to YGOProDeck.
Worker egress shares Cloudflare IPs, and a burst above YGOProDeck's ~20 req/s
limit triggers a **1-hour IP ban** that would also break the nightly card-data
cron for every user. The code already bounds the blast radius (bisection capped
at 20 probes/request, 10s fetch timeouts, 24h negative-cache), so this rule is
belt-and-braces.

Zone `moriarty-media.uk` (id `4d5db35c43396f5dff6089a7f1c66bc6`):

- expression: `starts_with(http.request.uri.path, "/api/cards")`
- 30 requests / 1 minute, counted by IP (+ `cf.colo.id`)
- action: Block, 60s mitigation timeout

Create either:

- Dashboard: Security → WAF → Rate limiting rules → Create rule (values above), or
- API: add `CLOUDFLARE_API_TOKEN` (Zone → WAF → Edit, plus Zone → Zone → Read) to
  `.env`, then `PUT /zones/<zone>/rulesets/phases/http_ratelimit/entrypoint`
  with one rule carrying `action: "block"` and
  `ratelimit: { characteristics: ["ip.src", "cf.colo.id"], period: 60, requests_per_period: 30, mitigation_timeout: 60 }`.

## Other deferred items

- Turnstile token **replay rejection** is enforced by Cloudflare (single-use
  tokens); the success path is verified live, an explicit replay demo is not needed.
- Local `data/card-images/` (~2 GB) is intentionally kept; it is regenerable via
  `scripts/seed-images.mjs`.
