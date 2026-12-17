#!/usr/bin/env node
/**
 * Register the `/draft` slash command with Discord.
 *
 * Reads `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID` and (when set)
 * `DISCORD_GUILD_ID` from the environment, falling back to `.dev.vars`. With a
 * guild id it registers *guild-scoped* (instant, and the right choice in dev);
 * otherwise it registers the command globally (which can take up to an hour to
 * propagate). `--dry-run` prints the request target and JSON body and exits.
 *
 * Usage:
 *   node scripts/register-discord-commands.mjs --dry-run
 *   node scripts/register-discord-commands.mjs
 *
 * `COMMANDS` is the single source of truth copied verbatim from
 * `src/lib/discord/commands.ts`; `src/lib/discord/commands.test.ts` asserts the
 * two are deeply equal, so keep them in lockstep.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const API = 'https://discord.com/api/v10';

/** Exact body for `PUT /applications/{id}/commands` — mirrors `DISCORD_COMMANDS`. */
export const COMMANDS = [
	{
		// `type` omitted: Discord defaults an application command to CHAT_INPUT (1).
		name: 'draft',
		description: 'Create, join and play a Yu-Gi-Oh! draft',
		options: [
			{
				type: 1,
				name: 'link',
				description: 'Link your Discord account to your YGO Draft account'
			},
			{
				type: 1,
				name: 'create',
				description: 'Create a draft and open a private channel for it',
				options: [
					{
						type: 3,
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
					{ type: 4, name: 'players', description: 'Number of players', required: true },
					{
						type: 3,
						name: 'cube',
						description: 'Cube id or name (omit to pick from your list)',
						autocomplete: true
					},
					{ type: 3, name: 'name', description: 'Optional draft name' },
					{
						type: 4,
						name: 'piles',
						description: 'Number of piles (Winston) / grid size (Grid)'
					},
					{ type: 4, name: 'pack_size', description: 'Cards per pack (Rochester/Async)' },
					{
						type: 4,
						name: 'deck_size',
						description: 'Cards each player drafts (Rochester/Grid/Async)'
					},
					{ type: 4, name: 'picks_per_pack', description: 'Picks per pack (Async)' },
					{
						type: 5,
						name: 'show_all_decks',
						description: 'Show every player’s deck at the end'
					},
					{
						type: 5,
						name: 'extra_deck',
						description: 'Move extra deck cards to the end of the pool'
					},
					{
						type: 5,
						name: 'allow_overlap',
						description: 'Allow overlapping pools (Async only)'
					},
					{
						type: 5,
						name: 'bundle_skip_turn',
						description: 'Rochester: taking a bundle costs the next pick'
					},
					{
						type: 5,
						name: 'public',
						description: 'Announce this draft in #lfg so anyone can join (default: off)'
					},
					{
						type: 3,
						name: 'source',
						description: 'How to rank the cube list',
						choices: [
							{ name: 'Favourites', value: 'favourites' },
							{ name: 'Mine', value: 'mine' },
							{ name: 'Popular', value: 'popular' }
						]
					}
				]
			},
			{ type: 1, name: 'join', description: 'Join the draft bound to this channel' },
			{ type: 1, name: 'start', description: 'Start this channel’s draft (creator only)' },
			{ type: 1, name: 'status', description: 'Show this draft’s status and web link' }
		]
	}
];

/** Parse `KEY=VALUE` lines from a `.dev.vars` file; `{}` when it is absent. */
function readDevVars(path = '.dev.vars') {
	const vars = {};
	let text;
	try {
		text = readFileSync(path, 'utf8');
	} catch {
		return vars;
	}
	for (const line of text.split('\n')) {
		const match = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/.exec(line);
		if (match) vars[match[1]] = match[2].trim();
	}
	return vars;
}

const cfg = (name, vars) => process.env[name] ?? vars[name] ?? '';

async function main() {
	const vars = readDevVars();
	const token = cfg('DISCORD_BOT_TOKEN', vars);
	const clientId = cfg('DISCORD_CLIENT_ID', vars);
	const guildId = cfg('DISCORD_GUILD_ID', vars);
	const dryRun = process.argv.includes('--dry-run');

	const target = guildId
		? `/applications/${clientId}/guilds/${guildId}/commands`
		: `/applications/${clientId}/commands`;

	if (dryRun) {
		console.log(`PUT ${API}${target}  (Authorization: Bot <token>)`);
		console.log(JSON.stringify(COMMANDS, null, 2));
		return;
	}
	if (!token || !clientId) {
		console.error('Missing DISCORD_BOT_TOKEN and/or DISCORD_CLIENT_ID (env or .dev.vars).');
		process.exitCode = 1;
		return;
	}

	const res = await fetch(`${API}${target}`, {
		method: 'PUT',
		headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
		body: JSON.stringify(COMMANDS)
	});
	const text = await res.text();
	if (!res.ok) {
		console.error(`Registration failed: ${res.status} ${text}`);
		process.exitCode = 1;
		return;
	}
	console.log(
		`Registered ${COMMANDS.length} command(s) ${guildId ? `in guild ${guildId}` : 'globally'}.`
	);
}

// Only run when invoked directly, so the unit test can import `COMMANDS`.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main().catch((err) => {
		console.error(err);
		process.exitCode = 1;
	});
}
