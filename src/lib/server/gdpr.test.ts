import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { clearPublishedCubeAuthors, clearUserVerificationTokens } from './gdpr.ts';

/**
 * Exercises the real D1 binding (wrangler's platform proxy, an isolated
 * throwaway persist dir) so the SQL and the `ON DELETE SET NULL` FK are
 * actually run — no build, no mock. Both helpers hold data nothing else clears
 * when the account goes: `public_cubes.author_name` (a publish-time snapshot)
 * and the `verification` rows better-auth never prunes.
 */
let db: D1Database;
let dispose: () => Promise<void>;
let dir: string;

beforeAll(async () => {
	dir = mkdtempSync(join(tmpdir(), 'ygo-gdpr-'));
	const proxy = await getPlatformProxy<{ DB: D1Database }>({
		configPath: 'wrangler.jsonc',
		persist: { path: dir }
	});
	db = proxy.env.DB;
	dispose = proxy.dispose;
	await db.prepare(`PRAGMA foreign_keys = ON`).run();
	await db
		.prepare(`CREATE TABLE user (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL)`)
		.run();
	await db
		.prepare(
			`CREATE TABLE public_cubes (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				author_id TEXT REFERENCES user(id) ON DELETE SET NULL,
				author_name TEXT,
				cards TEXT NOT NULL DEFAULT '[]'
			)`
		)
		.run();
	await db
		.prepare(
			`CREATE TABLE verification (
				id TEXT PRIMARY KEY,
				identifier TEXT NOT NULL,
				value TEXT NOT NULL,
				expires_at INTEGER NOT NULL,
				created_at INTEGER NOT NULL,
				updated_at INTEGER NOT NULL
			)`
		)
		.run();
}, 60_000);

afterAll(async () => {
	await dispose?.();
	rmSync(dir, { recursive: true, force: true });
});

describe('clearPublishedCubeAuthors', () => {
	it("removes the author name from the deleted user's cubes, leaving them published", async () => {
		await db
			.prepare(`INSERT INTO user (id,name,email) VALUES ('u1','Alice','a@x'),('u2','Bob','b@x')`)
			.run();
		await db
			.prepare(
				`INSERT INTO public_cubes (id,name,author_id,author_name) VALUES ('c1','C1','u1','Alice'),('c2','C2','u2','Bob')`
			)
			.run();

		// The delete route runs this before the `user` row goes.
		await clearPublishedCubeAuthors(db, 'u1');
		// Then the FK nulls `author_id`, which is what keeps the cube published.
		await db.prepare(`DELETE FROM user WHERE id = 'u1'`).run();

		const { results } = await db
			.prepare(`SELECT id, author_id, author_name FROM public_cubes ORDER BY id`)
			.all<{ id: string; author_id: string | null; author_name: string | null }>();

		expect(results).toEqual([
			{ id: 'c1', author_id: null, author_name: null },
			{ id: 'c2', author_id: 'u2', author_name: 'Bob' }
		]);
	});

	it('is a no-op for a user with no published cubes', async () => {
		await db.prepare(`INSERT INTO user (id,name,email) VALUES ('u3','Cara','c@x')`).run();
		await expect(clearPublishedCubeAuthors(db, 'u3')).resolves.toBeUndefined();
	});
});

describe('clearUserVerificationTokens', () => {
	const row = (id: string, identifier: string, value: string) =>
		db
			.prepare(
				`INSERT INTO verification (id,identifier,value,expires_at,created_at,updated_at)
				 VALUES (?,?,?,unixepoch(),unixepoch(),unixepoch())`
			)
			.bind(id, identifier, value)
			.run();

	it("deletes the departing user's rows while another user's survive", async () => {
		// Alice's rows: a password-reset row (value = her id) and a plain-address
		// row (the safety-net clause). Bob's rows must be untouched.
		await row('v1', 'reset-password:tok1', 'u1');
		await row('v2', 'alice@x', 'reset-password:tok1');
		await row('v3', 'reset-password:tok2', 'u2');
		await row('v4', 'bob@x', 'reset-password:tok3');

		await clearUserVerificationTokens(db, 'u1', 'alice@x');

		const { results } = await db
			.prepare(`SELECT id FROM verification ORDER BY id`)
			.all<{ id: string }>();
		expect(results.map((r) => r.id)).toEqual(['v3', 'v4']);
	});

	it('matches nothing for a user with no rows', async () => {
		await expect(clearUserVerificationTokens(db, 'nobody', 'nobody@x')).resolves.toBeUndefined();
	});
});
