import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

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
		picksPerPack: integer('picks_per_pack').default(1)
	},
	// `drafts_created_by_idx`: the per-user/day draft-limit query filters on these
	// two, in that order. `drafts_created_at_idx`: the retention sweep deletes by age.
	(t) => [
		index('drafts_created_by_idx').on(t.createdBy, t.createdAt),
		index('drafts_created_at_idx').on(t.createdAt)
	]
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
		customRarity: text('custom_rarity')
	},
	// A draft's cube indexes are unique — enforced here and by the create route, so
	// the engine can key cards by `index` without collision.
	(t) => [
		index('cubes_draft_id_idx').on(t.draftId),
		uniqueIndex('cubes_draft_id_index_unique').on(t.draftId, t.index)
	]
);

/**
 * better-auth tables (`user`, `session`, `account`, `verification`), generated
 * to match the auth config. Re-exported so the one drizzle schema passed to
 * `drizzleAdapter` and `drizzle-kit` carries both the domain and auth tables.
 */
export * from './auth.schema';
