import { describe, expect, it } from 'vitest';
// The registration script re-declares the same JSON with no TS imports, so the
// two sources are compared directly (see the header of commands.ts).
import { COMMANDS } from '../../../scripts/register-discord-commands.mjs';
import { DISCORD_COMMANDS, createSelectId, customId, parseCustomId } from './commands.ts';

const DRAFT_ID = '11111111-1111-1111-1111-111111111111';

interface Option {
	type: number;
	name: string;
	description: string;
	required?: boolean;
	options?: Option[];
}

interface Command {
	name: string;
	description: string;
	options?: Option[];
}

const commands = DISCORD_COMMANDS as Command[];

/** Visit every option, nested subcommand options included. */
function eachOption(options: Option[] | undefined, fn: (o: Option) => void): void {
	for (const option of options ?? []) {
		fn(option);
		eachOption(option.options, fn);
	}
}

describe('DISCORD_COMMANDS shape', () => {
	it('is a single /draft command', () => {
		expect(commands).toHaveLength(1);
		expect(commands[0].name).toBe('draft');
	});

	it('keeps names lowercase ≤32 and descriptions ≤100', () => {
		for (const command of commands) {
			expect(command.name).toBe(command.name.toLowerCase());
			expect(command.name.length).toBeLessThanOrEqual(32);
			expect(command.description.length).toBeLessThanOrEqual(100);
			eachOption(command.options, (option) => {
				expect(option.name).toBe(option.name.toLowerCase());
				expect(option.name.length).toBeLessThanOrEqual(32);
				expect(option.description.length).toBeLessThanOrEqual(100);
			});
		}
	});

	it('caps each options array at 25 and lists required options first', () => {
		for (const command of commands) {
			const arrays: (Option[] | undefined)[] = [command.options];
			eachOption(command.options, (option) => arrays.push(option.options));
			for (const options of arrays) {
				expect((options ?? []).length).toBeLessThanOrEqual(25);
				let seenOptional = false;
				for (const option of options ?? []) {
					if (option.required) expect(seenOptional).toBe(false);
					else seenOptional = true;
				}
			}
		}
	});
});

describe('custom_id builders', () => {
	it('stay within Discord’s 100-char cap', () => {
		const ids = [
			customId.join(DRAFT_ID),
			customId.start(DRAFT_ID),
			customId.winstonPick(99, DRAFT_ID),
			customId.winstonDecline(99, DRAFT_ID),
			customId.gridSelect('row', 99, DRAFT_ID),
			customId.gridSelect('col', 99, DRAFT_ID),
			customId.rochesterOpen(DRAFT_ID),
			customId.rochesterPick(99, DRAFT_ID),
			customId.ydk(DRAFT_ID),
			customId.deckCode(DRAFT_ID)
		];
		for (const id of ids) expect(id.length).toBeLessThanOrEqual(100);
	});
});

describe('parseCustomId', () => {
	it('round-trips every builder', () => {
		expect(parseCustomId(customId.join(DRAFT_ID))).toEqual({ kind: 'join', draftId: DRAFT_ID });
		expect(parseCustomId(customId.start(DRAFT_ID))).toEqual({ kind: 'start', draftId: DRAFT_ID });
		expect(parseCustomId(customId.winstonPick(2, DRAFT_ID))).toEqual({
			kind: 'winston',
			action: 'pick',
			pile: 2,
			draftId: DRAFT_ID
		});
		expect(parseCustomId(customId.winstonDecline(0, DRAFT_ID))).toEqual({
			kind: 'winston',
			action: 'decline',
			pile: 0,
			draftId: DRAFT_ID
		});
		expect(parseCustomId(customId.gridSelect('row', 4, DRAFT_ID))).toEqual({
			kind: 'grid',
			axis: 'row',
			index: 4,
			draftId: DRAFT_ID
		});
		expect(parseCustomId(customId.gridSelect('col', 1, DRAFT_ID))).toEqual({
			kind: 'grid',
			axis: 'col',
			index: 1,
			draftId: DRAFT_ID
		});
		expect(parseCustomId(customId.rochesterOpen(DRAFT_ID))).toEqual({
			kind: 'rochester-open',
			draftId: DRAFT_ID
		});
		expect(parseCustomId(customId.rochesterPick(7, DRAFT_ID))).toEqual({
			kind: 'rochester-pick',
			cardIndex: 7,
			draftId: DRAFT_ID
		});
		expect(parseCustomId(customId.ydk(DRAFT_ID))).toEqual({ kind: 'ydk', draftId: DRAFT_ID });
		expect(parseCustomId(customId.deckCode(DRAFT_ID))).toEqual({
			kind: 'deck-code',
			draftId: DRAFT_ID
		});
	});

	it('distinguishes the dj / dr:pack / dy prefixes', () => {
		expect(parseCustomId(`dj:${DRAFT_ID}`)?.kind).toBe('join');
		expect(parseCustomId(`dr:pack:${DRAFT_ID}`)?.kind).toBe('rochester-open');
		expect(parseCustomId(`dr:pick:3:${DRAFT_ID}`)?.kind).toBe('rochester-pick');
		expect(parseCustomId(`dy:${DRAFT_ID}`)?.kind).toBe('ydk');
		expect(parseCustomId(`dk:${DRAFT_ID}`)?.kind).toBe('deck-code');
	});

	it('returns null for anything it does not own', () => {
		expect(parseCustomId('nope')).toBeNull();
		expect(parseCustomId('dj')).toBeNull();
		expect(parseCustomId('dk')).toBeNull();
		expect(parseCustomId('dw:pick:x:' + DRAFT_ID)).toBeNull();
		expect(parseCustomId('dg:side:1:' + DRAFT_ID)).toBeNull();
		expect(parseCustomId('dr:pick:' + DRAFT_ID)).toBeNull();
	});
});

describe('registration script', () => {
	it('declares the exact body commands.ts does', () => {
		expect(COMMANDS).toEqual(DISCORD_COMMANDS);
	});
});

describe('create select custom_id', () => {
	it('round-trips every field', () => {
		const id = createSelectId({
			method: 'asynchronous',
			players: 4,
			piles: 3,
			packSize: 20,
			deckSize: 8,
			picksPerPack: 2,
			showAllDecks: true,
			extraDeck: true,
			allowOverlap: true,
			bundleSkipTurn: true,
			public: true,
			name: 'Friday Night'
		});
		expect(id.length).toBeLessThanOrEqual(100);
		expect(parseCustomId(id)).toEqual({
			kind: 'create-select',
			options: {
				method: 'asynchronous',
				players: 4,
				piles: 3,
				packSize: 20,
				deckSize: 8,
				picksPerPack: 2,
				showAllDecks: true,
				extraDeck: true,
				allowOverlap: true,
				bundleSkipTurn: true,
				public: true,
				name: 'Friday Night'
			}
		});
	});

	it('encodes absent fields as - and unset flags as -', () => {
		const id = createSelectId({ method: 'winston', players: 2 });
		expect(id).toBe('dc|winston|2|-|-|-|-|-');
		expect(parseCustomId(id)).toEqual({
			kind: 'create-select',
			options: {
				method: 'winston',
				players: 2,
				showAllDecks: false,
				extraDeck: false,
				allowOverlap: false,
				bundleSkipTurn: false,
				public: false
			}
		});
	});

	it('drops the name when the id would overflow the 100-char cap', () => {
		const id = createSelectId({ method: 'rochester', players: 2, name: 'x'.repeat(200) });
		expect(id.length).toBeLessThanOrEqual(100);
		expect(id).not.toContain('x');
		expect(parseCustomId(id)).toEqual({
			kind: 'create-select',
			options: {
				method: 'rochester',
				players: 2,
				showAllDecks: false,
				extraDeck: false,
				allowOverlap: false,
				bundleSkipTurn: false,
				public: false
			}
		});
	});

	it('rejects malformed create ids', () => {
		expect(parseCustomId('dc|winston|2|-|-|-|-')).toBeNull();
		expect(parseCustomId('dc|nope|2|-|-|-|-|-')).toBeNull();
		expect(parseCustomId('dc|winston|x|-|-|-|-|-')).toBeNull();
	});
});
