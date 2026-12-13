# Scripts

Run directly with `node` (no package/workspace needed).

## `seed-images.mjs` — local downloader

Resumable, rate-limited download of card images into `data/card-images/` (YGOProDeck
bans an IP for 1h above 20 req/s, so the global spacing limiter is load-bearing).
Env: `OUT_DIR`, `RATE` (15 req/s), `CONCURRENCY` (4), `LIMIT` (ids).

```bash
node scripts/seed-images.mjs                                              # full run
LIMIT=5 node scripts/seed-images.mjs                                      # tiny test
node scripts/seed-images.mjs --selfcheck                                  # rate limiter
```

## `upload-images.mjs` — R2 bulk uploader

Resumable upload of the downloaded `.jpg`s to Cloudflare R2 via the S3 API (SigV4
hand-rolled on `node:crypto`, zero deps, no transcode). Extension-less keys
`cards/{id}` and `cards/{id}_small`. Lists existing remote keys first so reruns only
upload missing objects. Env: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT`,
`R2_BUCKET` (=ygo-draft-images), and `OUT_DIR` / `CONCURRENCY` / `PREFIX` / `DRY_RUN`.

```bash
node scripts/upload-images.mjs --dry-run                                  # plan, no creds
node scripts/upload-images.mjs                                            # real upload
node scripts/upload-images.mjs --selfcheck                                # SigV4 vector
```

## `seed-public-cubes.mjs` — built-in cubes → the public library

Publishes the two built-in cubes (`goat-cube`, `generic-cube-magnum-opus`) as
**featured public** rows in `public_cubes`, so `/cubes` lists them and
`/create?cube=<id>` can draft them. This replaced the in-form "Select Pre-made
cube" picker, which is now a link to `/cubes`.

It parses `static/*.csv` (UTF-8 BOM, CR-only line endings, no header row), computes
the same `cards_hash` the app's duplicate check uses (shared via
`src/lib/server/cube-hash.ts`), and reads each card's `tcg_date` from **local** D1.

It writes one idempotent SQL file and prints the command to apply it:

```bash
node scripts/seed-public-cubes.mjs                                        # generate the SQL
pnpm exec wrangler d1 execute ygo-draft --local  --file scripts/seed-public-cubes.sql
pnpm exec wrangler d1 execute ygo-draft --remote --file scripts/seed-public-cubes.sql
```

The generated `scripts/seed-public-cubes.sql` is **gitignored** — regenerate it
rather than committing it. Both cubes contain card `4031928`, which has no
`tcg_date`, so their `tcg_date_min/max` are `NULL` and they are excluded from the
date-range filters; that is the documented rule for a cube holding any undated card.
