# "It's your turn" Web Push + chime

Lets a draft reach a player who is away from the app: a Web Push notification when
the turn moves to them, and an in-page chime when their tab is open but hidden.
Deliberately the smallest complete feature — one event, one channel (push), no
preferences matrix, no email fallback, no notification inbox.

Pattern copied from `f1-trader` (`PWA-NOTIFICATIONS.md` there): pass-through
service worker, VAPID + `@block65/webcrypto-web-push` (WebCrypto + `fetch`, so it
runs on Workers; Node `web-push` cannot), dead-endpoint pruning, capability-URL
discipline.

## Pieces

| Piece                     | File                                                                           |
| ------------------------- | ------------------------------------------------------------------------------ |
| Sender (VAPID + RFC 8291) | `src/lib/server/push.ts`                                                       |
| Who to notify + dedupe    | `src/lib/server/draft-push.ts` (pure deps, unit-tested)                        |
| Trigger                   | `worker/draft-room.ts` → `applyActionCore` / `start`, via `pushTurn`           |
| Device row                | `push_subscriptions` (`src/lib/server/db/schema.ts`, migration `0019`)         |
| Endpoints                 | `src/routes/api/push/{subscribe,unsubscribe,resubscribe}/+server.ts`           |
| Service worker            | `static/sw.js` (pass-through; push, notificationclick, pushsubscriptionchange) |
| Manifest + head tags      | `static/manifest.webmanifest`, `src/app.html`                                  |
| Client helpers            | `src/lib/push-client.ts`                                                       |
| Settings UI               | `src/lib/components/NotificationDevice.svelte` (Account tab on `/my`)          |
| Chime                     | `src/lib/utils/chime.ts`, armed in `src/routes/+layout.svelte`                 |

## Schema

```
push_subscriptions(id, user_id → user ON DELETE CASCADE, endpoint UNIQUE,
                   p256dh, auth, expiration_time, created_at, updated_at)
index push_subscriptions_user_idx (user_id)
```

One row per device. `endpoint` identifies the device, so `/api/push/subscribe`
upserts on it (a re-subscribe replaces the row, and the endpoint moves to whoever
is signed in on that device). **The endpoint is a capability URL** — anyone
holding it can push to that device — so it is never logged and never echoed to a
client.

## Endpoints

- `POST /api/push/subscribe` — session required; shape-checks the subscription
  (`https:` endpoint, `p256dh`, `auth`), upserts on `endpoint`. Also the reconcile
  target: the settings panel re-posts the live subscription on each visit.
- `POST /api/push/unsubscribe` — session required; deletes the caller's row for
  that endpoint. Idempotent.
- `POST /api/push/resubscribe` — the service worker's `pushsubscriptionchange`
  path. Authorised by a session **or** by `oldEndpoint` matching a stored row
  (the old endpoint is the capability); replaces the row. A request matching
  nothing is refused.

## Trigger rules

After every applied action (and once on start), the `DraftRoom` DO calls
`pushTurnNotifications` through `ctx.waitUntil`, so a push can never delay or fail
a turn. For each player who must act now:

- winston / grid: the current player.
- rochester: every seat that has not picked this rotation.
- asynchronous: none — there is no turn order (each player picks their own slice
  in parallel).

A player is **not** notified when:

- they are the actor of the action that produced this state (`actorId`) — a
  winston decline keeps the turn, and a Discord actor has no tab in the room;
- they have a live socket in the room (`active`) — a hidden tab still has one, and
  that tab plays the page chime instead;
- the stored turn signature already matches (`pushsig:<userId>` in DO storage) —
  this is the dedupe claim, written **before** sending, so a repeated trigger or
  a racing action cannot notify twice, and the turn returning to the same player
  with no state change is silent.

Signatures mirror the Discord DM ones: winston `currentPlayer:pileIndex:cardIndexes`,
grid `currentPlayer:draftedCount`, rochester `round:packIndex:packLength`.

Delivery: one push per stored device. `404`/`410` deletes the row (`pruned`);
`429` is counted (`rate-limited`) and not retried — the next turn carries the next
notice; anything else counts as `failed`. One log line per send attempt batch
(`{"event":"turn-push",…counts}`), never an endpoint, message or error body.

Payload: `{ title: "Your turn", body: "<draft name> is waiting for your pick.",
url: "/draft?id=<id>", tag: "draft-<id>" }`. The tag is **display dedupe only** — the
service worker replaces a pending notice carrying the same tag. It is deliberately
not sent as the push `Topic` header: RFC 8030 caps `Topic` at 32 base64url
characters and `draft-<uuid>` is 42, which some push services answer with a 400 for
the whole request. TTL 1 h.

Cosmetic: an unnamed draft (no `drafts.name` and no cube name) uses its UUID as the
body's draft label, because the DO has no other label to show. Naming a draft fixes
the copy.

## VAPID configuration (required before any push is sent)

The committed state has a placeholder public key, which disables sending cleanly
(`no-vapid`, no network call). To turn it on:

1. `npx web-push generate-vapid-keys --json` (ad-hoc; `web-push` is not a runtime
   dependency — it is Node-only and would break the Worker bundle).
2. Write the **same public key** into all three copies:
   `wrangler.jsonc` → `vars.VAPID_PUBLIC_KEY`, `src/lib/push-client.ts` →
   `VAPID_PUBLIC_KEY`, `static/sw.js` → `VAPID_PUBLIC_KEY`.
3. `VAPID_PRIVATE_KEY`: Worker secret for production
   (`npx wrangler secret put VAPID_PRIVATE_KEY`); locally in `.dev.vars`.
4. `VAPID_SUBJECT` must be a `mailto:` address (a localhost URI is rejected by
   Safari); it is already set in `wrangler.jsonc`.
5. Re-run `pnpm gen` after changing `wrangler.jsonc` (`pnpm check` compares the
   generated types).

Rotating the pair invalidates every existing subscription.

## Client behaviour

- The service worker is registered on first load (root layout). It caches nothing,
  has no `install`/`activate`/`skipWaiting`/`clientsClaim` — a new worker waits for
  a reload so a deploy cannot swap JS mid-draft.
- `/sw.js` and `/manifest.webmanifest` are routed through the Worker
  (`assets.run_worker_first`) so it can send `Cache-Control: public, max-age=0,
must-revalidate`. A browser caches a service-worker script for up to 24 h.
- Push handler: **always** shows the notification, on every platform. There is no
  client-side focused/visible check: the server already skips the push for any
  player with a connected room socket (the hidden-tab case is covered by the page
  chime), a window check cannot see a second device, and iOS revokes the push
  permission when a push arrives with no visible notification — so gating in the
  worker risks losing the permission itself. Active-tab suppression is the
  server's job, by design.
- The settings panel never prompts on load (permission is gesture-bound), explains
  where to go after a denial, and shows the Add-to-Home-Screen step on an
  un-installed iOS device (iOS only delivers push to an installed app).
- Reconcile: when permission is granted, the panel reads the live subscription and
  re-posts it (`/api/push/subscribe` upserts, so the common case is a no-op). The
  stored endpoint is never sent to the client, so there is nothing to compare.
- Chime: `visibilitychange` is not reported to the server; the page plays a
  two-note Web Audio chime when the turn becomes the viewer's **and**
  `document.hidden`. Audio is armed by the first pointer/key event (autoplay
  policy), so a tab that has never been clicked stays silent. A per-account
  on/off switch lives in the settings panel (`localStorage`, per device — a sound
  is a property of the device that plays it).
- No custom sound on the Web Push path: the OS default only.

## Tests

- `src/lib/server/push.test.ts` — real P-256 keypairs generated in the test, mocked
  `fetch`: happy path (VAPID header, encrypted body), **no `Topic` header even for a
  42-char per-draft tag**, 404/410 pruning result, 429 `Retry-After` (seconds and
  HTTP-date), 500, network throw, no-VAPID, oversized payload, placeholder/partial
  VAPID config.
- `src/lib/server/push-subscription.test.ts` — the shape caps: https-only endpoint,
  2 KB endpoint / 256-byte key ceilings, missing keys.
- `src/lib/server/draft-push.test.ts` — the real engine builds the states; fakes for
  sockets/subscriptions/storage/send: only the current player in winston, every
  unpicked seat in rochester, the next player after a move (never the mover), a
  winston decline does not notify the actor, connected players skipped with no
  notice built, one push per device, dedupe on a repeated trigger, dead pruning,
  429 counted, grid only pushes the next player.

## Still needs a real device

Notification permission cannot be granted headlessly, so the end-to-end path is
unproven by any test here. On a real device: install the app, enable notifications
in `/my`, have another player start a draft and take a turn while this device is
away — the notification must arrive and open `/draft?id=…`. Then test the chime
with a hidden tab, and the denial copy by blocking notifications first.

## Known cuts

- **Async drafts send nothing** — no turn order to announce.
- The chime needs a prior click (autoplay policy) and only fires while a draft tab
  is open; a fully closed tab is the push path's job.
- Push while a tab is open is suppressed by the **server** (live socket), hidden or
  not — the page chime covers the hidden case, so a muted device with a hidden tab
  gets no alert. The service worker itself never suppresses: anything that reaches
  it is shown.
- The sound preference is per account **per device** (`localStorage`), not synced.
- No retry of a `429`/failed send: the claim is already written and the next turn
  re-notifies.
- The dedupe claim is not atomic (read signature → write claim are two steps), so
  two triggers racing inside a sub-millisecond window can both send. The worst case
  is one duplicate notification, never a lost one; closing it would need a
  compare-and-set DO storage does not offer.
- iOS revokes push permission when a push arrives without a visible notification,
  which is why the service worker always shows one — the server, not the worker,
  owns active-tab suppression.
