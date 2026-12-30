/**
 * One-build integration gate.
 *
 * Builds the Worker once with the e2e env, starts one local `wrangler dev` on
 * 4173, then runs every functional suite against it sequentially:
 *
 *   async HTTP → live WebSocket/HTTP → Playwright browser → cube library
 *
 * The Node suites seed their own local D1 rows (`LOCAL_D1=1`) instead of calling
 * `/api/cards`, so no test can reach YGOProDeck. Playwright attaches to the same
 * server (`E2E_EXTERNAL_SERVER=1`) instead of building/serving a second copy.
 *
 * Run: pnpm test:integration
 */
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 4173;
const BASE = `http://localhost:${PORT}`;
const LOG = join(tmpdir(), 'ygo-integration-gate.log');
// One throwaway D1 per gate run: a stale local database can no longer make the
// gate pass or fail based on another lane's state.
const PERSIST_TO = mkdtempSync(join(tmpdir(), 'ygo-gate-'));
const GATE_ENV = { ...process.env, WRANGLER_PERSIST_TO: PERSIST_TO };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let server;
let logFd;

function killPort(port) {
	const out = spawnSync('bash', ['-c', `lsof -ti:${port} 2>/dev/null || true`], {
		encoding: 'utf8'
	}).stdout.trim();
	for (const pid of out.split(/\s+/).filter(Boolean)) {
		const n = Number(pid);
		if (!Number.isFinite(n) || n === process.pid) continue;
		try {
			process.kill(n, 'SIGTERM');
		} catch {
			/* already gone */
		}
	}
}

function run(label, args, env = {}) {
	console.log(`\n=== ${label} ===`);
	const started = Date.now();
	const result = spawnSync('pnpm', args, {
		stdio: 'inherit',
		env: { ...GATE_ENV, ...env }
	});
	if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status})`);
	console.log(`=== ${label} passed in ${((Date.now() - started) / 1000).toFixed(1)}s ===`);
}

async function startServer() {
	killPort(PORT);
	logFd = openSync(LOG, 'w');
	console.log(`Starting one Worker on ${BASE} (log: ${LOG}) ...`);
	server = spawn(
		'pnpm',
		[
			'exec',
			'wrangler',
			'dev',
			'worker/index.ts',
			'--persist-to',
			PERSIST_TO,
			'--port',
			String(PORT),
			'--infer-origin-from-routes=false',
			'--var',
			`BETTER_AUTH_URL:${BASE}`
		],
		{ stdio: ['ignore', logFd, logFd], detached: true, env: GATE_ENV }
	);

	for (let i = 0; i < 240; i++) {
		try {
			const res = await fetch(`${BASE}/api/cards?ids=`);
			if (
				res.status === 200 &&
				(res.headers.get('content-type') || '').includes('application/json')
			)
				return;
		} catch {
			/* not up yet */
		}
		await sleep(250);
	}
	throw new Error(`wrangler dev did not become ready on ${BASE}`);
}

function stopServer() {
	if (server) {
		try {
			process.kill(-server.pid, 'SIGTERM'); // kill the detached process group
		} catch {
			/* already gone */
		}
		server = undefined;
	}
	killPort(PORT);
	if (logFd !== undefined) {
		try {
			closeSync(logFd);
		} catch {
			/* already closed */
		}
		logFd = undefined;
	}
}

function printLogTail() {
	if (!existsSync(LOG)) return;
	const lines = readFileSync(LOG, 'utf8').trimEnd().split('\n');
	console.error(`\n--- ${LOG} (last 80 lines) ---`);
	console.error(lines.slice(-80).join('\n'));
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
	process.on(signal, () => {
		stopServer();
		process.exit(130);
	});
}

try {
	run('build', ['build'], { VITE_E2E: '1' });
	run('typecheck', ['exec', 'svelte-check', '--tsconfig', './tsconfig.json']);
	run('local D1 migrations', [
		'exec',
		'wrangler',
		'd1',
		'migrations',
		'apply',
		'ygo-draft',
		'--local',
		'--force',
		'--persist-to',
		PERSIST_TO
	]);
	await startServer();

	const env = { BASE_URL: BASE, LOCAL_D1: '1', PORT: String(PORT) };
	run('async HTTP', ['test:async'], env);
	run('live WebSocket/HTTP', ['test:realtime'], env);
	// Local D1 is SQLite: parallel workers can hit SQLITE_BUSY on concurrent
	// sign-ups. Serialize the browser suite; the Node suites already run alone.
	run('Playwright browser', ['exec', 'playwright', 'test', '--workers=1'], {
		...env,
		E2E_EXTERNAL_SERVER: '1'
	});
	run('cube library', ['test:cubes'], env);
	run('Discord interactions', ['test:discord'], { PORT: '4191', MOCK_PORT: '4192' });
	run('account link', ['test:account-link'], { PORT: '4178' });

	console.log('\nALL INTEGRATION PASS');
} catch (err) {
	console.error(`\nINTEGRATION FAIL: ${err?.message ?? err}`);
	printLogTail();
	process.exitCode = 1;
} finally {
	stopServer();
	rmSync(PERSIST_TO, { recursive: true, force: true });
}
