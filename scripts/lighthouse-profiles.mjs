/**
 * Lighthouse profile of every rendered page, mobile + desktop.
 *
 * Runs against the built app on the e2e preview port (4173), reusing a running
 * one or starting `pnpm preview` itself — never builds, so it cannot collide
 * with the parallel lanes' build lock. Raw JSON + HTML reports land in the
 * gitignored `lighthouse/reports/`; `lighthouse/summary.json` holds the score
 * table this script prints. Scores are recorded, never enforced (thresholds 0).
 *
 * Auth pages use a persistent Chromium profile plus the same anonymous
 * sign-in the e2e helpers use; the CDP port is opened explicitly so
 * playwright-lighthouse can drive the same profile (and therefore see the
 * session cookie). One profile + port per page run.
 *
 * Run:   pnpm test:lighthouse [--form=mobile|desktop] [--only=slug,slug]
 */
import { chromium } from '@playwright/test';
import { playAudit } from 'playwright-lighthouse';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import path from 'node:path';

const BASE = process.env.BASE_URL ?? 'http://localhost:4173';
const REPORTS = path.resolve('lighthouse/reports');
const SUMMARY = path.resolve('lighthouse/summary.json');
const CAPTCHA = 'XXXX.DUMMY.TOKEN.XXXX';
const CARDS = Array.from({ length: 24 }, (_, i) => 90000000 + i);

const args = process.argv.slice(2);
const flag = (name, fallback) => {
	const hit = args.find((a) => a.startsWith(`--${name}=`));
	return hit ? hit.slice(name.length + 3) : fallback;
};
const FORMS = flag('form', 'mobile,desktop').split(',');
const ONLY = flag('only', '');
const only = ONLY ? new Set(ONLY.split(',')) : null;

// ── pages ───────────────────────────────────────────────────────────────────
// `auth` pages sign in first; a `path` function creates the data the page needs
// and returns the path to profile. The draft pages use the 24 `e2e` cards that
// `e2e/helpers.ts seedLocalD1` puts in local D1.

async function createDraft(ctx, draft) {
	const res = await ctx.request.post(`${BASE}/api/drafts`, {
		headers: { origin: BASE },
		data: {
			draft,
			cubes: CARDS.map((card_id, index) => ({ card_id, index }))
		}
	});
	if (res.status() !== 201) throw new Error(`create draft failed (${res.status()})`);
	return (await res.json()).id;
}

const winston = {
	draft_method: 'winston',
	pool_size: 24,
	number_of_players: 2,
	number_of_piles: 3,
	pack_size: 3,
	drafted_deck_size: 8,
	show_all_decks: true
};
const asyncDraft = {
	draft_method: 'asynchronous',
	pool_size: 24,
	number_of_players: 1,
	pack_size: 3,
	picks_per_pack: 1,
	drafted_deck_size: 8
};

/** The public cube the library's first render links to; goat-cube if seeded. */
async function firstCube() {
	const res = await fetch(`${BASE}/api/cubes`);
	const { cubes } = await res.json();
	return (cubes.find((c) => c.id === 'goat-cube') ?? cubes[0]).id;
}

const PAGES = [
	{ name: 'home', path: '/' },
	{ name: 'cubes', path: '/cubes' },
	{ name: 'cube-detail', path: async () => `/cubes/${await firstCube()}` },
	{ name: 'guides', path: '/guides' },
	{ name: 'guide-winston', path: '/guides/winston' },
	{ name: 'guide-rochester', path: '/guides/rochester' },
	{ name: 'guide-grid', path: '/guides/grid' },
	{ name: 'guide-asynchronous', path: '/guides/asynchronous' },
	{ name: 'builder', path: '/builder' },
	{ name: 'my', path: '/my', auth: true },
	{
		name: 'draft-room',
		path: async (ctx) => `/draft?id=${await createDraft(ctx, winston)}`,
		auth: true
	},
	{
		name: 'async-draft',
		path: async (ctx) => `/async-draft?id=${await createDraft(ctx, asyncDraft)}`,
		auth: true
	}
];

// ── helpers ─────────────────────────────────────────────────────────────────

const freePort = () =>
	new Promise((resolve, reject) => {
		const srv = createServer();
		srv.on('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const { port } = srv.address();
			srv.close(() => resolve(port));
		});
	});

async function signIn(ctx) {
	const res = await ctx.request.post(`${BASE}/api/auth/sign-in/anonymous`, {
		headers: { origin: BASE, 'x-captcha-response': CAPTCHA },
		data: {}
	});
	if (res.status() !== 200) throw new Error(`anonymous sign-in failed (${res.status()})`);
}

// Lighthouse's own desktop preset, so desktop scores mean the same thing as
// `lighthouse --preset=desktop`. Mobile is Lighthouse's default emulation.
const DESKTOP = {
	formFactor: 'desktop',
	screenEmulation: {
		mobile: false,
		width: 1350,
		height: 940,
		deviceScaleFactor: 1,
		disabled: false
	},
	throttling: { rttMs: 40, throughputKbps: 10240, cpuSlowdownMultiplier: 1 }
};

const ZERO = { performance: 0, accessibility: 0, 'best-practices': 0, seo: 0 };

/** Keep only the audits that matter for a fix plan, in report order. */
const DIAGNOSTICS = [
	'server-response-time',
	'render-blocking-resources',
	'unused-javascript',
	'unused-css-rules',
	'total-byte-weight',
	'uses-long-cache-ttl',
	'font-display',
	'third-party-summary',
	'mainthread-work-breakdown',
	'bootup-time',
	'dom-size',
	'uses-responsive-images',
	'uses-optimized-images',
	'unsized-images'
];

function summarize(lhr) {
	const score = (id) => {
		const s = lhr.categories[id]?.score;
		return s === null || s === undefined ? null : Math.round(s * 100);
	};
	const metric = (id) => {
		const a = lhr.audits[id];
		return a && a.score !== null ? { value: a.numericValue, display: a.displayValue } : null;
	};
	const audit = (id) => {
		const a = lhr.audits[id];
		if (!a || a.score === null || a.score === undefined || a.score === 1) return null;
		return {
			id,
			title: a.title,
			display: a.displayValue,
			savingsMs: Math.round(a.details?.overallSavingsMs ?? 0),
			savingsBytes: a.details?.overallSavingsBytes ?? 0
		};
	};

	return {
		url: lhr.finalDisplayedUrl,
		scores: {
			performance: score('performance'),
			accessibility: score('accessibility'),
			'best-practices': score('best-practices'),
			seo: score('seo')
		},
		metrics: {
			fcp: metric('first-contentful-paint'),
			lcp: metric('largest-contentful-paint'),
			tbt: metric('total-blocking-time'),
			cls: metric('cumulative-layout-shift'),
			si: metric('speed-index'),
			ttfb: metric('server-response-time')
		},
		diagnostics: DIAGNOSTICS.map(audit)
			.filter(Boolean)
			.sort((a, b) => b.savingsMs - a.savingsMs)
	};
}

async function profile(spec, form) {
	const port = await freePort();
	const profileDir = path.join('/tmp/opencode', `lh-profile-${process.pid}-${port}`);
	const ctx = await chromium.launchPersistentContext(profileDir, {
		args: [`--remote-debugging-port=${port}`]
	});
	try {
		if (spec.auth) await signIn(ctx);
		const target = typeof spec.path === 'function' ? await spec.path(ctx) : spec.path;
		const page = await ctx.newPage();
		// No pre-navigation: Lighthouse's own cold load is the thing measured.
		const out = await playAudit({
			page,
			url: BASE + target,
			port,
			thresholds: ZERO,
			ignoreError: true,
			opts: form === 'desktop' ? { ...DESKTOP } : {},
			reports: {
				formats: { json: true, html: true },
				directory: REPORTS,
				name: `${spec.name}-${form}`
			}
		});
		return { path: target, ...summarize(out.lhr) };
	} finally {
		await ctx.close();
		await rm(profileDir, { recursive: true, force: true });
	}
}

/** Reuse the running preview, or start one and stop it again on exit. */
async function ensureServer() {
	try {
		const res = await fetch(BASE, { signal: AbortSignal.timeout(2000) });
		if (res.ok) return null;
	} catch {
		/* not running */
	}
	const child = spawn('pnpm', ['preview'], { stdio: 'ignore', detached: true });
	for (let i = 0; i < 60; i++) {
		await new Promise((r) => setTimeout(r, 1000));
		try {
			const res = await fetch(BASE, { signal: AbortSignal.timeout(1000) });
			if (res.ok) {
				console.log(`started preview on ${BASE}`);
				const stop = () => {
					try {
						process.kill(-child.pid);
					} catch {
						/* already gone */
					}
				};
				process.on('exit', stop);
				process.on('SIGINT', () => process.exit(130));
				return stop;
			}
		} catch {
			/* still booting */
		}
	}
	process.kill(-child.pid);
	throw new Error(`no app on ${BASE} — build first: VITE_E2E=1 pnpm build`);
}

// ── run ─────────────────────────────────────────────────────────────────────

const stopServer = await ensureServer();
await mkdir(REPORTS, { recursive: true });

const rows = [];
for (const spec of PAGES) {
	if (only && !only.has(spec.name)) continue;
	for (const form of FORMS) {
		process.stdout.write(`\n▶ ${spec.name} (${form}) … `);
		try {
			const r = await profile(spec, form);
			rows.push({ name: spec.name, form, ...r });
			console.log(
				`${r.scores.performance}/${r.scores.accessibility}/${r.scores['best-practices']}/${r.scores.seo}`
			);
		} catch (e) {
			rows.push({ name: spec.name, form, error: String(e?.message ?? e) });
			console.log(`SKIPPED (${e?.message ?? e})`);
		}
	}
}

await writeFile(SUMMARY, JSON.stringify(rows, null, '\t'));

const cell = (v) => (v === null || v === undefined ? '–' : v);
const table = [
	'| Page | Form | Perf | A11y | BP | SEO | FCP | LCP | TBT | CLS | SI |',
	'| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
	...rows.map((r) =>
		r.error
			? `| ${r.name} | ${r.form} | error: ${r.error.replaceAll('|', '/')} | | | | | | | | |`
			: `| ${r.name} | ${r.form} | ${r.scores.performance} | ${r.scores.accessibility} | ${r.scores['best-practices']} | ${r.scores.seo} | ${cell(r.metrics.fcp?.display)} | ${cell(r.metrics.lcp?.display)} | ${cell(r.metrics.tbt?.display)} | ${cell(r.metrics.cls?.display)} | ${cell(r.metrics.si?.display)} |`
	)
];
console.log(`\n${table.join('\n')}\n\nraw reports: ${REPORTS}\nsummary: ${SUMMARY}`);

stopServer?.();
