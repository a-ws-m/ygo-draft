/**
 * Generate the SQL that seeds the built-in cubes as **featured public**
 * rows in `public_cubes`, so `/cubes` lists them and `/?cube=<id>` can
 * draft them. The in-form "Select Pre-made cube" picker is retired — the button
 * on `/` now links to `/cubes`, and these rows are what it lists.
 *
 * Plain Node ESM — imports the pure `cardsHash`/`cubeAggregates` from
 * `src/lib/server/cube-hash.ts` (no DB import there) so the stored `cards_hash`
 * matches what the app's duplicate check computes. Card ids + their
 * `api_data.misc_info[0].tcg_date` are read from **local** D1 with read-only
 * `wrangler d1 execute --json` queries (chunked to D1's 100-param cap).
 *
 * Writes ONE idempotent SQL file (`INSERT … ON CONFLICT(id) DO UPDATE`) and
 * prints its path + the remote apply command. Applying it is left to the
 * orchestrator (see the printed command).
 *
 * Run:   node scripts/seed-public-cubes.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { cardsHash, cubeAggregates } from '../src/lib/server/cube-hash.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'scripts', 'seed-public-cubes.sql');

// The built-in cubes' metadata. This is now its only home: the in-form
// `premadeCubes` array in DraftForm.svelte was removed when the picker became a
// link to `/cubes`.
const CUBES = [
	{
		id: 'goat-cube',
		name: 'Goat Format Cube',
		description: 'A cube featuring cards from the classic 2005 "Goat Format" era of Yu-Gi-Oh!',
		credits: 'By Skully from the GoatFormat.com Discord.',
		filename: 'goat-cube.csv',
		cardCount: 600
	},
	{
		id: 'generic-cube-magnum-opus',
		name: 'Generic Cube: Magnum Opus',
		description:
			'A huge cube of cards that all function somewhat generically, varying from trash to somewhat overpowered. This cube may slow down the site during loading!',
		credits: 'By Retrorage',
		filename: 'generic-cube-magnum-opus.csv',
		cardCount: 3060
	},
	{
		id: 'demigamers-gx-cube',
		name: 'DemiGamers GX Card List',
		description:
			'A Yu-Gi-Oh! cube from the DemiGamers. Watch them on Twitch: https://www.twitch.tv/demigamers',
		credits: 'By DemiGamers',
		filename: 'demigamers-gx-cube.csv',
		cardCount: 1204
	},
	{
		id: 'dino-rabbit',
		name: 'Dino Rabbit',
		description:
			'Mostly authentic to the Dino Rabbit/2012 format. Draw on turn one, no priority, and old Field Spell rules. Recommended ~70 cards per player.',
		credits: 'By NCconroy',
		filename: 'dino-rabbit.csv',
		cardCount: 296
	},
	{
		id: 'edison-cube',
		name: 'Edison Cube V1',
		description:
			'This cube was made to emulate the flexible deckbuilding and gameplay experience of Edison Format.',
		credits: 'By TheRJB0',
		filename: 'edison-cube.csv',
		cardCount: 361
	}
];

const D1_ID_CHUNK = 100; // D1 caps a statement at 100 bound params.
const D1_STMT_CHUNK = 40000; // D1 caps a SQL statement at 100 KB; split the JSON blob well under that.

/**
 * Parse a cube CSV to an ordered id list. The files are UTF-8 BOM'd with
 * **CR-only** line endings and no header, so strip the BOM, split on `\r`, and
 * read the first comma-separated field (the id — the quoted name may itself
 * contain commas/quotes, so nothing else is parsed). `quantity` is always 1.
 */
function parseCubeCsv(filename) {
	const text = readFileSync(join(ROOT, 'static', filename), 'utf8').replace(/^\uFEFF/, '');
	return text
		.split('\r')
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => Number(line.slice(0, line.indexOf(','))));
}

/** Read-only local-D1 query → rows (wrangler may log before the JSON). */
function d1Json(sql) {
	const r = spawnSync(
		'pnpm',
		['exec', 'wrangler', 'd1', 'execute', 'ygo-draft', '--local', '--json', '--command', sql],
		{ encoding: 'utf8' }
	);
	if (r.status !== 0) throw new Error(`d1 query failed: ${r.stderr || r.stdout}`);
	return JSON.parse(r.stdout.slice(r.stdout.indexOf('[')))[0].results;
}

/** id → `tcg_date` (or null) for every id present in `cards`, chunked. */
function fetchTcgDates(ids) {
	const dates = new Map();
	for (let i = 0; i < ids.length; i += D1_ID_CHUNK) {
		const chunk = ids.slice(i, i + D1_ID_CHUNK);
		const rows = d1Json(
			`select id, json_extract(api_data, '$.misc_info[0].tcg_date') as d from cards where id in (${chunk.join(',')})`
		);
		for (const row of rows) dates.set(row.id, row.d ?? null);
	}
	return dates;
}

const sqlStr = (v) =>
	v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;
const sqlNum = (v) => (v === null || v === undefined ? 'NULL' : String(v));

async function buildRow(cube) {
	const ids = parseCubeCsv(cube.filename);
	if (ids.length !== cube.cardCount)
		throw new Error(`${cube.id}: parsed ${ids.length} ids, expected ${cube.cardCount}`);
	if (ids.some((id) => !Number.isInteger(id) || id <= 0))
		throw new Error(`${cube.id}: CSV has a non-integer id`);

	const cards = ids.map((card_id, index) => ({ card_id, index, custom_rarity: null }));
	const hash = await cardsHash(cards);
	const dates = fetchTcgDates([...new Set(ids)]);
	const agg = cubeAggregates(cards, dates);
	const missing = [...new Set(ids)].filter((id) => !dates.has(id));

	return {
		cube,
		hash,
		agg,
		missing,
		cardsJson: JSON.stringify(cards),
		values: `(${[
			sqlStr(cube.id),
			sqlStr(cube.name),
			sqlStr(cube.description),
			'NULL', // author_id — built-in, no user
			sqlStr(cube.credits),
			sqlStr('public'),
			sqlStr('published'),
			sqlNum(cards.length),
			"''", // cards — filled by the chunked UPDATEs below
			sqlStr(hash),
			sqlNum(agg.cardIdMin),
			sqlNum(agg.cardIdMax),
			sqlStr(agg.tcgDateMin),
			sqlStr(agg.tcgDateMax),
			'1' // is_featured
		].join(', ')})`
	};
}

/** Split a string into <= size-char pieces (ASCII JSON, so no code-point risk). */
function chunks(s, size) {
	const out = [];
	for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
	return out;
}

async function main() {
	const rows = [];
	for (const cube of CUBES) rows.push(await buildRow(cube));

	const cols =
		'id, name, description, author_id, author_name, visibility, status, ' +
		'card_count, cards, cards_hash, card_id_min, card_id_max, tcg_date_min, tcg_date_max, is_featured';
	const updates = cols
		.split(', ')
		.filter((c) => c !== 'id')
		.map((c) => `${c} = excluded.${c}`)
		.concat('updated_at = unixepoch()')
		.join(', ');

	const parts = [`-- Built-in public cubes (seed-public-cubes.mjs) — idempotent.`];
	for (const r of rows) {
		// One row statement (cards reset to '' so a rerun can't double-append)…
		parts.push(
			`INSERT INTO public_cubes (${cols}) VALUES\n  ${r.values}\nON CONFLICT(id) DO UPDATE SET ${updates};`
		);
		// …then the blob appended in chunks (D1's 100 KB statement cap).
		for (const c of chunks(r.cardsJson, D1_STMT_CHUNK))
			parts.push(
				`UPDATE public_cubes SET cards = cards || ${sqlStr(c)} WHERE id = ${sqlStr(r.cube.id)};`
			);
	}
	const sql = parts.join('\n') + '\n';

	writeFileSync(OUT, sql);

	for (const r of rows) {
		console.log(
			`${r.cube.id}: ${r.cube.cardCount} cards, hash ${r.hash.slice(0, 12)}…, ` +
				`ids ${r.agg.cardIdMin}-${r.agg.cardIdMax}, ` +
				`tcg ${r.agg.tcgDateMin ?? 'NULL'}..${r.agg.tcgDateMax ?? 'NULL'}` +
				(r.missing.length
					? `, ${r.missing.length} id(s) not in cards: ${r.missing.join(', ')}`
					: '')
		);
	}
	console.log(`\nWrote ${OUT}`);
	console.log(`Apply to local:  pnpm exec wrangler d1 execute ygo-draft --local --file ${OUT}`);
	console.log(`Apply to remote: pnpm exec wrangler d1 execute ygo-draft --remote --file ${OUT}`);
}

await main();
