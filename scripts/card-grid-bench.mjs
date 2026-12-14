/**
 * Benchmark for the photon card-grid compositor (src/lib/discord/card-grid.ts).
 *
 * Measures the two memory strategies — a direct `watermark()` blit loop versus a
 * manual raw-pixel row-copy into one JS buffer — crossed with the two encoders
 * (JPEG q85, PNG), for 9-, 16- and 25-card grids. Every combination runs in a
 * fresh child process so `maxRSS` is the true per-compose peak (Node's maxRSS
 * never shrinks). The 25 source JPEGs are fetched once into a cache and reused.
 *
 * Run: node scripts/card-grid-bench.mjs            (9/16/25 × both strategies × both encoders)
 *      node scripts/card-grid-bench.mjs --sweep    (memory curve: 9/16/25/36/49, shipped path)
 *
 * The --sweep mode fits peak wasm memory against canvas area so a pack size can
 * be chosen against workerd's 128 MB isolate ceiling.
 *
 * Caveats: Node RSS is only a *proxy* for workerd isolate memory — workerd
 * accounts differently and has a hard 128 MB isolate limit; treat the numbers as
 * relative, not absolute. The wasm `memory` growth line is the real per-isolate
 * figure and is not a Node artifact.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initPhoton, PhotonImage, watermark } from '@cf-wasm/photon';
import { CARD_H, CARD_W, composeCardGrid, gridLayout } from '../src/lib/discord/card-grid.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = process.env.BENCH_CACHE || join(root, 'node_modules/.cache/card-grid-bench');
const IMG_BASE = 'https://img.ygo.moriarty-media.uk/cards';
const JPEG_QUALITY = 85;
const BG = [0x1e, 0x1f, 0x22, 0xff];

/** First `n` ids from the goat cube — real cards that exist in the bucket. */
function cardIds(n) {
	const csv = readFileSync(join(root, 'static/goat-cube.csv'), 'utf8');
	const ids = [];
	for (const line of csv.split(/[\r\n]+/)) {
		const m = /^(\d+),/.exec(line);
		if (m) ids.push(Number(m[1]));
		if (ids.length >= n) break;
	}
	return ids;
}

async function download(id) {
	const path = join(CACHE, `${id}_small.jpg`);
	if (existsSync(path)) return;
	const res = await fetch(`${IMG_BASE}/${id}_small`);
	if (!res.ok) throw new Error(`fetch ${id} → ${res.status}`);
	writeFileSync(path, Buffer.from(await res.arrayBuffer()));
}

function loadSmall(id) {
	const cached = join(CACHE, `${id}_small.jpg`);
	if (existsSync(cached)) return new Uint8Array(readFileSync(cached));
	const local = join(root, `data/card-images/${id}_small.jpg`);
	if (existsSync(local)) return new Uint8Array(readFileSync(local));
	throw new Error(`no local image for ${id} (run the parent first to cache)`);
}

function backgroundPixels(width, height) {
	const px = new Uint8Array(width * height * 4);
	for (let i = 0; i < px.length; i += 4) {
		px[i] = BG[0];
		px[i + 1] = BG[1];
		px[i + 2] = BG[2];
		px[i + 3] = BG[3];
	}
	return px;
}

function encode(img, encoder) {
	return encoder === 'jpeg' ? img.get_bytes_jpeg(JPEG_QUALITY) : img.get_bytes();
}

/** Strategy A: decode each card and blit it with `watermark` (clones the dest per blit). */
function composeWatermark(cards, layout, encoder) {
	const grid = new PhotonImage(
		backgroundPixels(layout.width, layout.height),
		layout.width,
		layout.height
	);
	try {
		for (let i = 0; i < cards.length; i++) {
			const card = PhotonImage.new_from_byteslice(cards[i]);
			try {
				if (card.get_width() !== CARD_W || card.get_height() !== CARD_H) {
					throw new Error(
						`card ${i} is ${card.get_width()}×${card.get_height()}, expected ${CARD_W}×${CARD_H}`
					);
				}
				watermark(
					grid,
					card,
					BigInt(layout.x(i % layout.columns)),
					BigInt(layout.y(Math.floor(i / layout.columns)))
				);
			} finally {
				card.free();
			}
		}
		return encode(grid, encoder);
	} finally {
		grid.free();
	}
}

/** Strategy B: row-copy each card's raw RGBA into one JS buffer, then one PhotonImage. */
function composeBuffer(cards, layout, encoder) {
	const grid = backgroundPixels(layout.width, layout.height);
	for (let i = 0; i < cards.length; i++) {
		const card = PhotonImage.new_from_byteslice(cards[i]);
		try {
			const raw = card.get_raw_pixels(); // RGBA, copied out of wasm
			const ox = layout.x(i % layout.columns);
			const oy = layout.y(Math.floor(i / layout.columns));
			for (let y = 0; y < CARD_H; y++) {
				const src = y * CARD_W * 4;
				const dst = ((oy + y) * layout.width + ox) * 4;
				grid.set(raw.subarray(src, src + CARD_W * 4), dst);
			}
		} finally {
			card.free();
		}
	}
	const img = new PhotonImage(grid, layout.width, layout.height);
	try {
		return encode(img, encoder);
	} finally {
		img.free();
	}
}

function imageSize(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (view.getUint32(0) === 0x89504e47)
		return { width: view.getUint32(16), height: view.getUint32(20) };
	for (let i = 2; i < bytes.length - 9; ) {
		if (view.getUint8(i) !== 0xff) {
			i++;
			continue;
		}
		const marker = view.getUint8(i + 1);
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
			return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
		}
		i += 2 + view.getUint16(i + 2);
	}
	throw new Error('unrecognised image');
}

/** Runs one combination in this (fresh) process and prints a single JSON result line. */
async function runOne(count, strategy, encoder) {
	const ids = cardIds(count);
	const cards = ids.map(loadSmall);
	const columns = Math.ceil(Math.sqrt(count));
	const layout = gridLayout(count, columns);
	const compose = strategy === 'buffer' ? composeBuffer : composeWatermark;

	const mem = (await initPhoton.ensure()).memory;
	const wasmStart = mem.buffer.byteLength;

	compose(cards, layout, encoder); // warm-up (JIT + wasm growth)
	const baseRss = process.resourceUsage().maxRSS;
	const times = [];
	let cpu = 0;
	let out;
	for (let i = 0; i < 5; i++) {
		const c0 = process.cpuUsage();
		const s = performance.now();
		out = compose(cards, layout, encoder);
		times.push(performance.now() - s);
		const d = process.cpuUsage(c0);
		cpu = Math.max(cpu, (d.user + d.system) / 1000);
	}
	times.sort((a, b) => a - b);

	const result = {
		count,
		columns,
		variant: `${strategy}/${encoder}`,
		medianMs: +times[2].toFixed(1),
		minMs: +times[0].toFixed(1),
		maxMs: +times[4].toFixed(1),
		cpuMs: +cpu.toFixed(1),
		peakRssDeltaMb: +((process.resourceUsage().maxRSS - baseRss) / 1024).toFixed(1),
		peakRssMb: +(process.resourceUsage().maxRSS / 1024).toFixed(1),
		wasmStartMb: +(wasmStart / 1048576).toFixed(2),
		wasmPeakMb: +(mem.buffer.byteLength / 1048576).toFixed(2),
		outKiB: +(out.length / 1024).toFixed(0),
		px: imageSize(out),
		totalPixels: layout.width * layout.height,
		parity: null
	};
	// The shipped module is the buffer/JPEG path; prove the bench measures it.
	if (strategy === 'buffer' && encoder === 'jpeg') {
		const mod = await composeCardGrid({ cards, columns });
		result.parity = mod.length === out.length && mod.every((b, i) => b === out[i]);
	}
	console.log(`RESULT ${JSON.stringify(result)}`);
}

const VARIANTS = [
	['watermark', 'jpeg'],
	['watermark', 'png'],
	['buffer', 'jpeg'],
	['buffer', 'png']
];

/** Spawns one fresh child process for a combination and returns its parsed result. */
function runChild(count, strategy, encoder) {
	const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
		encoding: 'utf8',
		env: {
			...process.env,
			BENCH_CHILD: '1',
			BENCH_COUNT: String(count),
			BENCH_STRATEGY: strategy,
			BENCH_ENCODER: encoder
		}
	});
	const line = r.stdout.split('\n').find((l) => l.startsWith('RESULT '));
	if (!line) {
		process.stderr.write(r.stderr || r.stdout);
		throw new Error(`child failed for ${count}/${strategy}/${encoder}`);
	}
	return JSON.parse(line.slice('RESULT '.length));
}

function printMatrix(rows) {
	console.log(
		[
			'cards',
			'variant',
			'median ms',
			'min/max',
			'cpu ms',
			'RSS Δ MB',
			'RSS MB',
			'wasm MB',
			'out KiB',
			'px',
			'parity'
		].join('\t')
	);
	for (const r of rows) {
		console.log(
			[
				r.count,
				r.variant,
				r.medianMs,
				`${r.minMs}/${r.maxMs}`,
				r.cpuMs,
				r.peakRssDeltaMb,
				r.peakRssMb,
				`${r.wasmStartMb}→${r.wasmPeakMb}`,
				r.outKiB,
				`${r.px.width}×${r.px.height}`,
				r.parity == null ? '' : r.parity
			].join('\t')
		);
	}
}

/**
 * Memory curve for the shipped path: peak wasm memory versus canvas area, so a
 * pack size can be chosen against workerd's 128 MB isolate ceiling. Peak scales
 * with the grid's pixel count, not the card count, so the limit is reported in
 * total pixels. Each size runs in a fresh process (wasm memory never shrinks).
 */
function printSweep(rows) {
	console.log(
		[
			'cards',
			'cols',
			'px',
			'Mpx',
			'wasm peak MB',
			'wasm start MB',
			'RSS MB',
			'out KiB',
			'median ms'
		].join('\t')
	);
	for (const r of rows) {
		console.log(
			[
				r.count,
				r.columns,
				`${r.px.width}×${r.px.height}`,
				(r.totalPixels / 1e6).toFixed(2),
				r.wasmPeakMb,
				r.wasmStartMb,
				r.peakRssMb,
				r.outKiB,
				r.medianMs
			].join('\t')
		);
	}

	// Least-squares slope through (totalPixels, wasmPeak) — the per-area cost.
	const n = rows.length;
	const mx = rows.reduce((s, r) => s + r.totalPixels, 0) / n;
	const my = rows.reduce((s, r) => s + r.wasmPeakMb, 0) / n;
	const slope =
		rows.reduce((s, r) => s + (r.totalPixels - mx) * (r.wasmPeakMb - my), 0) /
		rows.reduce((s, r) => s + (r.totalPixels - mx) ** 2, 0);
	const intercept = my - slope * mx;
	const first = rows[0];
	const last = rows[n - 1];
	console.log(
		`\nwasm peak ≈ ${(slope * 1e6).toFixed(2)} B/px (${intercept.toFixed(1)} MB fixed) ` +
			`[${(last.wasmPeakMb - first.wasmPeakMb) / (last.count - first.count)} MB/card from ${first.count}→${last.count}]`
	);
	console.log(
		`${last.count} cards (${(last.totalPixels / 1e6).toFixed(2)} Mpx) peaks at ${last.wasmPeakMb} MB wasm — ` +
			`${(128 - last.wasmPeakMb).toFixed(0)} MB below the 128 MB isolate ceiling.`
	);
	// Leave the isolate ~half its budget for JS heap, code and the response body.
	const budgetMb = 64;
	const budgetPx = (budgetMb - intercept) / slope;
	console.log(
		`At a ${budgetMb} MB wasm budget (half the isolate, leaves room for JS heap/code): ` +
			`~${Math.floor(budgetPx / (last.totalPixels / last.count))} cards ≈ ${(budgetPx / 1e6).toFixed(1)} Mpx.`
	);
}

async function main() {
	if (process.env.BENCH_CHILD) {
		await runOne(
			Number(process.env.BENCH_COUNT),
			process.env.BENCH_STRATEGY,
			process.env.BENCH_ENCODER
		);
		return;
	}

	const sweep = process.argv.includes('--sweep');
	const sizes = sweep ? [9, 16, 25, 36, 49] : [9, 16, 25];
	const variants = sweep ? [['buffer', 'jpeg']] : VARIANTS;

	mkdirSync(CACHE, { recursive: true });
	const ids = cardIds(Math.max(...sizes));
	const t0 = performance.now();
	await Promise.all(ids.map(download));
	const bytes = ids.reduce((s, id) => s + readFileSync(join(CACHE, `${id}_small.jpg`)).length, 0);
	console.log(
		`cached ${ids.length} small JPEGs in ${(performance.now() - t0).toFixed(0)} ms (${(bytes / 1024).toFixed(0)} KiB in) → ${CACHE}\n`
	);

	const rows = [];
	for (const count of sizes) {
		for (const [strategy, encoder] of variants) {
			rows.push(runChild(count, strategy, encoder));
		}
	}

	console.log(
		'Node RSS is a proxy for workerd isolate memory; wasm mem is the real per-isolate figure.\n'
	);
	if (sweep) printSweep(rows);
	else printMatrix(rows);
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
