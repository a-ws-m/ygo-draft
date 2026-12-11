# Card image scripts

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
