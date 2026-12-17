/**
 * The `/draft` slash command (exact body for `PUT /applications/{id}/commands`)
 * plus the button `custom_id` builders and the single parser.
 *
 * `scripts/register-discord-commands.mjs` re-declares the same JSON and asserts
 * equality against `DISCORD_COMMANDS`; keep the two in lockstep.
 */
import { ApplicationCommandOptionType } from './types.ts';

const Option = ApplicationCommandOptionType;

/** Subcommands of `/draft`. Names are lowercase, ≤32 chars; descriptions ≤100. */
export const DISCORD_COMMANDS: unknown[] = [
	{
		// `type` omitted: Discord defaults an application command to CHAT_INPUT (1).
		name: 'draft',
		description: 'Create, join and play a Yu-Gi-Oh! draft',
		options: [
			{
				type: Option.SUB_COMMAND,
				name: 'link',
				description: 'Link your Discord account to your YGO Draft account'
			},
			{
				type: Option.SUB_COMMAND,
				name: 'create',
				description: 'Create a draft and open a private channel for it',
				options: [
					// Required options first (Discord requires this ordering).
					{
						type: Option.STRING,
						name: 'method',
						description: 'Draft method',
						required: true,
						choices: [
							{ name: 'Winston', value: 'winston' },
							{ name: 'Rochester', value: 'rochester' },
							{ name: 'Grid', value: 'grid' },
							{ name: 'Async', value: 'asynchronous' }
						]
					},
					{
						type: Option.INTEGER,
						name: 'players',
						description: 'Number of players',
						required: true
					},
					// Optional. `autocomplete` and `choices` are mutually exclusive,
					// so `cube` has no choices.
					{
						type: Option.STRING,
						name: 'cube',
						description: 'Cube id or name (omit to pick from your list)',
						autocomplete: true
					},
					{ type: Option.STRING, name: 'name', description: 'Optional draft name' },
					{
						type: Option.INTEGER,
						name: 'piles',
						description: 'Number of piles (Winston) / grid size (Grid)'
					},
					{
						type: Option.INTEGER,
						name: 'pack_size',
						description: 'Cards per pack (Rochester/Async)'
					},
					{
						type: Option.INTEGER,
						name: 'deck_size',
						description: 'Cards each player drafts (Rochester/Grid/Async)'
					},
					{ type: Option.INTEGER, name: 'picks_per_pack', description: 'Picks per pack (Async)' },
					{
						type: Option.BOOLEAN,
						name: 'show_all_decks',
						description: 'Show every player’s deck at the end'
					},
					{
						type: Option.BOOLEAN,
						name: 'extra_deck',
						description: 'Move extra deck cards to the end of the pool'
					},
					{
						type: Option.BOOLEAN,
						name: 'allow_overlap',
						description: 'Allow overlapping pools (Async only)'
					},
					{
						type: Option.BOOLEAN,
						name: 'bundle_skip_turn',
						description: 'Rochester: taking a bundle costs the next pick'
					},
					{
						type: Option.BOOLEAN,
						name: 'public',
						description: 'Announce this draft in #lfg so anyone can join (default: off)'
					},
					{
						type: Option.STRING,
						name: 'source',
						description: 'How to rank the cube list',
						choices: [
							{ name: 'Favourites', value: 'favourites' },
							{ name: 'Mine', value: 'mine' },
							{ name: 'Popular', value: 'popular' }
						]
					}
					// Rarity distribution is web-only (it needs per-rarity rates); not exposed here.
				]
			},
			{
				type: Option.SUB_COMMAND,
				name: 'join',
				description: 'Join the draft bound to this channel'
			},
			{
				type: Option.SUB_COMMAND,
				name: 'start',
				description: 'Start this channel’s draft (creator only)'
			},
			{
				type: Option.SUB_COMMAND,
				name: 'status',
				description: 'Show this draft’s status and web link'
			}
		]
	}
];

/**
 * `custom_id` builders. Every id is well under Discord's 100-char cap (drafts
 * use UUID ids), so no truncation is needed.
 */
export const customId = {
	join: (draftId: string) => `dj:${draftId}`,
	start: (draftId: string) => `ds:${draftId}`,
	winstonPick: (pile: number, draftId: string) => `dw:pick:${pile}:${draftId}`,
	winstonDecline: (pile: number, draftId: string) => `dw:decline:${pile}:${draftId}`,
	gridSelect: (kind: 'row' | 'col', index: number, draftId: string) =>
		`dg:${kind}:${index}:${draftId}`,
	rochesterOpen: (draftId: string) => `dr:pack:${draftId}`,
	rochesterPick: (cardIndex: number, draftId: string) => `dr:pick:${cardIndex}:${draftId}`,
	ydk: (draftId: string) => `dy:${draftId}`,
	deckCode: (draftId: string) => `dk:${draftId}`
};

/** The draft options a create-picker's String Select carries on its `custom_id`. */
export interface CreateSelectOptions {
	method: string;
	players: number;
	piles?: number;
	packSize?: number;
	deckSize?: number;
	picksPerPack?: number;
	showAllDecks?: boolean;
	extraDeck?: boolean;
	allowOverlap?: boolean;
	bundleSkipTurn?: boolean;
	public?: boolean;
	name?: string;
}

/** Booleans are packed into one bitfield so the picker's id stays short. */
const FLAG_SHOW_ALL = 1;
const FLAG_EXTRA_DECK = 2;
const FLAG_OVERLAP = 4;
const FLAG_PUBLIC = 8;
const FLAG_BUNDLE_SKIP = 16;
const CREATE_METHODS = ['winston', 'rochester', 'grid', 'asynchronous'] as const;

const posOrDash = (value: number | undefined): string =>
	value === undefined ? '-' : String(value);

/**
 * The create shortlist picker's `custom_id`: `dc|method|players|piles|pack|deck|picks|flags`
 * plus an optional `|name`. Positional, `-` for absent. The name is URL-encoded and
 * dropped when the whole id would exceed Discord's 100-char cap (the options matter
 * more than the label).
 */
export function createSelectId(o: CreateSelectOptions): string {
	const flags =
		(o.showAllDecks ? FLAG_SHOW_ALL : 0) |
		(o.extraDeck ? FLAG_EXTRA_DECK : 0) |
		(o.allowOverlap ? FLAG_OVERLAP : 0) |
		(o.bundleSkipTurn ? FLAG_BUNDLE_SKIP : 0) |
		(o.public ? FLAG_PUBLIC : 0);
	const base = [
		'dc',
		o.method,
		String(o.players),
		posOrDash(o.piles),
		posOrDash(o.packSize),
		posOrDash(o.deckSize),
		posOrDash(o.picksPerPack),
		flags ? String(flags) : '-'
	].join('|');
	if (!o.name) return base;
	const withName = `${base}|${encodeURIComponent(o.name)}`;
	return withName.length <= 100 ? withName : base;
}

/** What a `custom_id` encodes, or `null` if it is not one of ours. */
export type ParsedCustomId =
	| { kind: 'join'; draftId: string }
	| { kind: 'start'; draftId: string }
	| { kind: 'winston'; action: 'pick' | 'decline'; pile: number; draftId: string }
	| { kind: 'grid'; index: number; axis: 'row' | 'col'; draftId: string }
	| { kind: 'rochester-open'; draftId: string }
	| { kind: 'rochester-pick'; cardIndex: number; draftId: string }
	| { kind: 'ydk'; draftId: string }
	| { kind: 'deck-code'; draftId: string }
	| { kind: 'create-select'; options: CreateSelectOptions }
	| null;

/** Inverse of the builders above. Draft ids are UUIDs, so `:` never appears in one. */
export function parseCustomId(id: string): ParsedCustomId {
	// The create picker uses `|` as its separator (see `createSelectId`).
	if (id.startsWith('dc|')) return parseCreateSelect(id.split('|'));
	const parts = id.split(':');
	const prefix = parts[0];
	switch (prefix) {
		case 'dj':
			return parts.length === 2 ? { kind: 'join', draftId: parts[1] } : null;
		case 'ds':
			return parts.length === 2 ? { kind: 'start', draftId: parts[1] } : null;
		case 'dw': {
			const action = parts[1];
			if (parts.length !== 4 || (action !== 'pick' && action !== 'decline')) return null;
			const pile = Number(parts[2]);
			return Number.isInteger(pile) ? { kind: 'winston', action, pile, draftId: parts[3] } : null;
		}
		case 'dg': {
			const axis = parts[1];
			if (parts.length !== 4 || (axis !== 'row' && axis !== 'col')) return null;
			const index = Number(parts[2]);
			return Number.isInteger(index) ? { kind: 'grid', axis, index, draftId: parts[3] } : null;
		}
		case 'dr':
			if (parts.length === 3 && parts[1] === 'pack') {
				return { kind: 'rochester-open', draftId: parts[2] };
			}
			if (parts.length === 4 && parts[1] === 'pick') {
				const cardIndex = Number(parts[2]);
				return Number.isInteger(cardIndex)
					? { kind: 'rochester-pick', cardIndex, draftId: parts[3] }
					: null;
			}
			return null;
		case 'dy':
			return parts.length === 2 ? { kind: 'ydk', draftId: parts[1] } : null;
		case 'dk':
			return parts.length === 2 ? { kind: 'deck-code', draftId: parts[1] } : null;
		default:
			return null;
	}
}

const intField = (s: string): number | undefined => {
	if (s === '-') return undefined;
	const n = Number(s);
	return Number.isInteger(n) ? n : undefined;
};

/** A positive integer field, or undefined when absent/malformed. */
const sizeField = (s: string): number | undefined => {
	const n = intField(s);
	return n !== undefined && n >= 1 ? n : undefined;
};

/** Inverse of `createSelectId`. */
function parseCreateSelect(parts: string[]): ParsedCustomId {
	if (parts.length !== 8 && parts.length !== 9) return null;
	const [, method, playersStr, piles, pack, deck, picks, flagsStr, nameStr] = parts;
	if (!(CREATE_METHODS as readonly string[]).includes(method)) return null;
	const players = intField(playersStr);
	if (players === undefined || players < 1) return null;
	const flags = flagsStr === '-' ? 0 : intField(flagsStr);
	if (flags === undefined || flags < 0) return null;

	let name: string | undefined;
	if (nameStr !== undefined) {
		try {
			name = decodeURIComponent(nameStr) || undefined;
		} catch {
			return null; // malformed percent-encoding: not one of ours
		}
	}

	return {
		kind: 'create-select',
		options: {
			method,
			players,
			piles: sizeField(piles),
			packSize: sizeField(pack),
			deckSize: sizeField(deck),
			picksPerPack: sizeField(picks),
			showAllDecks: (flags & FLAG_SHOW_ALL) !== 0,
			extraDeck: (flags & FLAG_EXTRA_DECK) !== 0,
			allowOverlap: (flags & FLAG_OVERLAP) !== 0,
			bundleSkipTurn: (flags & FLAG_BUNDLE_SKIP) !== 0,
			public: (flags & FLAG_PUBLIC) !== 0,
			name
		}
	};
}
