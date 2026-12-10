import {
	bigint,
	bigserial,
	boolean,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	smallint,
	text,
	timestamp,
	uuid
} from 'drizzle-orm/pg-core';

/**
 * Domain tables, ported from the Supabase migrations. Everything Supabase-specific
 * (RLS, triggers, pg_cron, auth.*, storage) is dropped, as is the migration-era
 * policing (draft limits, status transitions, participant authz) — the Worker now
 * enforces that in server code. What remains is genuine data integrity: keys, FKs,
 * NOT NULLs and the `draft_method` enum. The app talks to these tables directly
 * through the Drizzle client in `./index.ts`.
 */

export const draftMethod = pgEnum('draft_method', ['winston', 'rochester', 'grid', 'asynchronous']);

/** Card data fetched from the YGO API (`20250504150240_separate_cards_table.sql`). */
export const cards = pgTable('cards', {
	id: bigint('id', { mode: 'number' }).primaryKey(),
	name: text('name').notNull(),
	type: text('type').notNull(),
	apiData: jsonb('api_data').notNull()
});

export const drafts = pgTable('drafts', {
	id: uuid('id').primaryKey().defaultRandom(),
	createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
	createdBy: uuid('created_by'),
	participants: uuid('participants').array(),
	status: text('status').default('waiting'),
	draftMethod: draftMethod('draft_method'),
	poolSize: bigint('pool_size', { mode: 'number' }),
	numberOfPlayers: smallint('number_of_players'),
	connectedUsers: smallint('connected_users').default(0),
	numberOfPiles: smallint('number_of_piles'),
	packSize: smallint('pack_size'),
	draftedDeckSize: integer('drafted_deck_size'),
	picksPerPack: integer('picks_per_pack').default(1),
	currentPlayer: smallint('current_player').default(0)
});

export const cubes = pgTable(
	'cubes',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		draftId: uuid('draft_id').references(() => drafts.id, { onDelete: 'cascade' }),
		cardId: bigint('card_id', { mode: 'number' }).references(() => cards.id),
		index: integer('index'),
		owner: text('owner'),
		pile: integer('pile'),
		picked: boolean('picked').default(false),
		customRarity: text('custom_rarity')
	},
	(t) => [index('cubes_draft_id_idx').on(t.draftId)]
);
