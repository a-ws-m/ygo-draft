import { sql } from 'drizzle-orm';
import {
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex
} from 'drizzle-orm/sqlite-core';
import { user } from './auth.schema';

/**
 * Domain tables, ported from the Supabase migrations and then from Postgres to
 * Cloudflare D1 (SQLite). Everything Supabase-specific (RLS, triggers, pg_cron,
 * auth.*, storage) is dropped, as is the migration-era policing (draft limits,
 * status transitions, participant authz) — the Worker now enforces that in server
 * code. What remains is genuine data integrity: keys, FKs and NOT NULLs. The app
 * talks to these tables through the Drizzle client in `./index.ts`.
 *
 * SQLite has no enum/jsonb/uuid types, so:
 *  - `draft_method` is plain text (allowed values: winston/rochester/grid/asynchronous);
 *  - `api_data` and `participants` are `text` columns storing JSON;
 *  - `drafts.id` is a text UUID generated in JS; timestamps are unix seconds.
 */

/** Card data fetched from the YGO API (`20250504150240_separate_cards_table.sql`). */
export const cards = sqliteTable('cards', {
	id: integer('id').primaryKey(),
	name: text('name').notNull(),
	type: text('type').notNull(),
	apiData: text('api_data', { mode: 'json' }).notNull()
});

/**
 * Small key/value store for the scheduled jobs. Currently the only key is
 * `database_version` — the last YGOProDeck `checkDBVer.php` version the refresh
 * has fully applied. The refresh short-circuits while it is unchanged (one request).
 */
export const meta = sqliteTable('meta', {
	key: text('key').primaryKey(),
	value: text('value')
});

export const drafts = sqliteTable(
	'drafts',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => crypto.randomUUID()),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.default(sql`(unixepoch())`)
			.notNull(),
		createdBy: text('created_by'),
		participants: text('participants', { mode: 'json' }).$type<string[]>(),
		status: text('status').default('waiting'),
		draftMethod: text('draft_method'),
		poolSize: integer('pool_size'),
		numberOfPlayers: integer('number_of_players'),
		numberOfPiles: integer('number_of_piles'),
		packSize: integer('pack_size'),
		draftedDeckSize: integer('drafted_deck_size'),
		picksPerPack: integer('picks_per_pack').default(1),
		// Creator option: picking a bundled parent in Rochester makes that player
		// sit out the next rotation. Off by default and ignored outside Rochester.
		bundleSkipTurn: integer('bundle_skip_turn', { mode: 'boolean' }).default(false).notNull(),
		// Creator-set option: show every participant's deck on the results screen.
		// Off by default (owner decision) — the results screen then shows only the
		// viewer's own deck.
		showAllDecks: integer('show_all_decks', { mode: 'boolean' }).default(false).notNull(),
		// Creator option: balance Rochester pack visits across seats.
		fairRochesterOrder: integer('fair_rochester_order', { mode: 'boolean' })
			.default(false)
			.notNull(),
		// Optional creator-supplied label (trimmed, ≤60 chars server-side), shown in
		// the waiting room and on the results screen. NULL when the creator left it
		// blank; the UI then falls back to the source cube's name or "Draft".
		name: text('name'),
		// When the draft finished. Written by the `DraftRoom` Durable Object's finish
		// path, never by `POST /api/drafts`; NULL while the draft is running.
		finishedAt: integer('finished_at', { mode: 'timestamp' }),
		// The public cube this draft was launched from, if any. A launch row is
		// written on finish (see `cube_launches`), never here.
		sourceCubeId: text('source_cube_id').references(() => publicCubes.id, { onDelete: 'set null' })
	},
	// `drafts_created_by_idx`: the per-user/day draft-limit query filters on these
	// two, in that order. `drafts_created_at_idx`: the retention sweep deletes by age.
	(t) => [
		index('drafts_created_by_idx').on(t.createdBy, t.createdAt),
		index('drafts_created_at_idx').on(t.createdAt)
	]
);

/**
 * Binds one Discord channel to one draft. `channel_id` is the private per-draft text
 * channel. `message_id` is the bot's current turn/results message in it (re-POSTed if
 * mod-deleted). The binding IS the channel manifest: channels are deleted before this row.
 */
export const discordBindings = sqliteTable(
	'discord_bindings',
	{
		channelId: text('channel_id').primaryKey(),
		guildId: text('guild_id'),
		draftId: text('draft_id')
			.notNull()
			.references(() => drafts.id, { onDelete: 'cascade' }),
		messageId: text('message_id'),
		// Where the *public* announcement lives (the invoking channel + message id),
		// captured after create. The `DraftRoom` DO PATCHes it as web joiners appear;
		// NULL when the announcement id was never captured (degrades to no seat sync).
		announcementChannelId: text('announcement_channel_id'),
		announcementMessageId: text('announcement_message_id'),
		// The turn message's current card-grid attachment (Discord snowflake) and the
		// composition hash it was uploaded for — so an unchanged re-push (the
		// ensure-on-connect path) retains the attachment instead of re-uploading it.
		attachmentId: text('attachment_id'),
		attachmentHash: text('attachment_hash'),
		createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.default(sql`(unixepoch())`)
			.notNull()
	},
	(t) => [uniqueIndex('discord_bindings_draft_id_unique').on(t.draftId)]
);

/**
 * Ids YGOProDeck has no card for, so a miss is not re-fetched on every request.
 * Rows older than the route's TTL are ignored (no scheduled cleanup needed).
 */
export const cardMisses = sqliteTable('card_misses', {
	id: integer('id').primaryKey(),
	fetchedAt: integer('fetched_at', { mode: 'timestamp' })
		.default(sql`(unixepoch())`)
		.notNull()
});

export const cubes = sqliteTable(
	'cubes',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		draftId: text('draft_id').references(() => drafts.id, { onDelete: 'cascade' }),
		cardId: integer('card_id').references(() => cards.id),
		index: integer('index'),
		owner: text('owner'),
		picked: integer('picked', { mode: 'boolean' }).default(false),
		customRarity: text('custom_rarity'),
		// This row is attached to the pool row at this cube index. Attached rows are
		// never dealt; they are awarded with their parent. No nesting.
		bundleParentIndex: integer('bundle_parent_index'),
		// This row belongs to every player's deck and is never dealt.
		isFree: integer('is_free', { mode: 'boolean' }).default(false).notNull()
	},
	// A draft's cube indexes are unique — enforced here and by the create route, so
	// the engine can key cards by `index` without collision.
	(t) => [
		index('cubes_draft_id_idx').on(t.draftId),
		uniqueIndex('cubes_draft_id_index_unique').on(t.draftId, t.index)
	]
);

/**
 * A cube entry as stored in `public_cubes.cards`. Same wire shape `POST /api/drafts`
 * accepts (`CubeInput`), so a published cube can seed a draft directly.
 */
export interface CubeCard {
	card_id: number;
	index: number;
	custom_rarity?: string | null;
	/** This row is attached to the row at this index (never dealt). */
	bundle_parent_index?: number | null;
	/** This row is in every player's deck (never dealt). */
	is_free?: boolean;
}

/**
 * A published cube in the public library. The card list is **one JSON blob**
 * (`cards`), not a rows table — the library is a browse/search surface, not a
 * queryable per-card store. Counts are never stored: upvotes and launches are
 * derived from the event rows below. `author_*` are snapshots taken at publish so
 * a later profile rename doesn't rewrite history.
 */
export const publicCubes = sqliteTable(
	'public_cubes',
	{
		// Built-in seeds may use a slug id; user cubes get a UUID.
		id: text('id')
			.primaryKey()
			.$defaultFn(() => crypto.randomUUID()),
		name: text('name').notNull(),
		description: text('description').default('').notNull(),
		authorId: text('author_id').references(() => user.id, { onDelete: 'set null' }),
		authorName: text('author_name'),
		visibility: text('visibility').default('unlisted').notNull(), // 'public' | 'unlisted'
		status: text('status').default('published').notNull(), // 'published' | 'removed'
		cardCount: integer('card_count'),
		cards: text('cards', { mode: 'json' }).$type<CubeCard[]>().notNull(),
		// Deterministic sha-256 of the sorted card list (see `cardsHash` in
		// `src/lib/server/cubes.ts`) — powers duplicate detection. Nullable: rows
		// published before this column exists have no hash.
		cardsHash: text('cards_hash'),
		// Range aggregates for the indexed card-id / TCG-release-date search
		// filters (PLAN F5-7), written from the card list at publish/update so a
		// range filter is a comparison, never a blob scan. `card_id_min/max` span
		// the cube's card ids. `tcg_date_min/max` (ISO `YYYY-MM-DD`, so lexical
		// order is chronological) are NULL when **any** card lacks `api_data.tcg_date`
		// — such a cube is excluded from date-range filters (see `cubeAggregates`).
		cardIdMin: integer('card_id_min'),
		cardIdMax: integer('card_id_max'),
		tcgDateMin: text('tcg_date_min'),
		tcgDateMax: text('tcg_date_max'),
		isFeatured: integer('is_featured', { mode: 'boolean' }).default(false).notNull(),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.default(sql`(unixepoch())`)
			.notNull(),
		updatedAt: integer('updated_at', { mode: 'timestamp' })
			.default(sql`(unixepoch())`)
			.$onUpdate(() => /* @__PURE__ */ new Date())
			.notNull()
	},
	(t) => [
		index('public_cubes_author_idx').on(t.authorId, t.createdAt),
		index('public_cubes_cards_hash_idx').on(t.cardsHash),
		index('public_cubes_card_id_range_idx').on(t.cardIdMin, t.cardIdMax),
		index('public_cubes_tcg_date_range_idx').on(t.tcgDateMin, t.tcgDateMax),
		// Names are unique across the whole library (public + unlisted), like user
		// display names. `where` makes it partial: a soft-deleted (`removed`) cube
		// frees its name, and there is no restore UI to reclaim it otherwise.
		uniqueIndex('public_cubes_name_unique')
			.on(t.name)
			.where(sql`${t.status} <> 'removed'`)
	]
);

/**
 * One row per upvote — the row IS the vote (PK `(cube_id, user_id)`), so a toggle
 * is an insert/delete. `cube_upvotes_cube_idx` serves the windowed counts.
 */
export const cubeUpvotes = sqliteTable(
	'cube_upvotes',
	{
		cubeId: text('cube_id')
			.notNull()
			.references(() => publicCubes.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.default(sql`(unixepoch())`)
			.notNull()
	},
	(t) => [
		primaryKey({ columns: [t.cubeId, t.userId] }),
		index('cube_upvotes_cube_idx').on(t.cubeId, t.createdAt)
	]
);

/**
 * One row per favourite — like `cube_upvotes`, the row IS the state (PK
 * `(cube_id, user_id)`), so a toggle is an insert/delete. Favourites are
 * **private**: there is no public count, so the index serves only the owner's
 * `?favourites=1` list.
 */
export const cubeFavourites = sqliteTable(
	'cube_favourites',
	{
		cubeId: text('cube_id')
			.notNull()
			.references(() => publicCubes.id, { onDelete: 'cascade' }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.default(sql`(unixepoch())`)
			.notNull()
	},
	(t) => [
		primaryKey({ columns: [t.cubeId, t.userId] }),
		index('cube_favourites_cube_idx').on(t.cubeId, t.createdAt)
	]
);

/**
 * One row per finished draft launched from a public cube (analytics). Inserted on
 * finish only, guarded by the scoring-integrity rules in
 * `src/lib/server/cube-launches.ts`; `user_id` is the draft creator (SET NULL if
 * that account is deleted).
 */
export const cubeLaunches = sqliteTable(
	'cube_launches',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		cubeId: text('cube_id')
			.notNull()
			.references(() => publicCubes.id, { onDelete: 'cascade' }),
		userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.default(sql`(unixepoch())`)
			.notNull()
	},
	(t) => [index('cube_launches_cube_idx').on(t.cubeId, t.createdAt)]
);

/**
 * One row per friend request / friendship (F5-5). The directed pair is unique
 * (`UNIQUE (requester_id, addressee_id)`) so a request can't be duplicated; the
 * reverse direction is a distinct row and is checked in server code (`POST
 * /api/friends` rejects any existing pair either way). `status` is `'pending'`
 * until the addressee accepts. Both FKs cascade, so deleting an account removes
 * its edges. The two `(id, status)` indexes serve the "my accepted friends" and
 * "my pending incoming/outgoing" lookups in both directions.
 */
export const friendships = sqliteTable(
	'friendships',
	{
		requesterId: text('requester_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		addresseeId: text('addressee_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		status: text('status').default('pending').notNull(), // 'pending' | 'accepted'
		createdAt: integer('created_at', { mode: 'timestamp' })
			.default(sql`(unixepoch())`)
			.notNull()
	},
	(t) => [
		uniqueIndex('friendships_pair_unique').on(t.requesterId, t.addresseeId),
		index('friendships_addressee_idx').on(t.addresseeId, t.status),
		index('friendships_requester_idx').on(t.requesterId, t.status)
	]
);

/**
 * Last-seen heartbeat for the friends "online" indicator (F5-5). One row per
 * signed-in user (PK `user_id`), upserted ~once a minute by `POST /api/presence`;
 * a user counts as **online** when `last_seen_at` is within 120 s. Cascades on
 * account delete.
 */
/**
 * Web Push subscriptions, one row per device (a browser profile's
 * `PushSubscription`). `endpoint` is unique — it identifies the device, so a
 * re-subscribe upserts and an endpoint can be reassigned to whoever signs in on
 * that device. `endpoint` is a **capability URL** (whoever holds it can push to
 * that device), so it is never logged or echoed to a client. Cascades on account
 * delete. `expiration_time` is unix seconds, or NULL when the browser sent none.
 */
export const pushSubscriptions = sqliteTable(
	'push_subscriptions',
	{
		id: integer('id').primaryKey({ autoIncrement: true }),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		endpoint: text('endpoint').notNull().unique(),
		p256dh: text('p256dh').notNull(),
		auth: text('auth').notNull(),
		expirationTime: integer('expiration_time', { mode: 'timestamp' }),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.default(sql`(unixepoch())`)
			.notNull(),
		updatedAt: integer('updated_at', { mode: 'timestamp' })
			.default(sql`(unixepoch())`)
			.notNull()
	},
	(t) => [index('push_subscriptions_user_idx').on(t.userId)]
);

export const presence = sqliteTable('presence', {
	userId: text('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	lastSeenAt: integer('last_seen_at', { mode: 'timestamp' })
		.default(sql`(unixepoch())`)
		.notNull()
});

/**
 * better-auth tables (`user`, `session`, `account`, `verification`), generated
 * to match the auth config. Re-exported so the one drizzle schema passed to
 * `drizzleAdapter` and `drizzle-kit` carries both the domain and auth tables.
 */
export * from './auth.schema';
