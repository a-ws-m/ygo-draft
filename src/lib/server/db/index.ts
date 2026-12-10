import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import { getRequestEvent } from '$app/server';
import * as schema from './schema';

export type Db = DrizzleD1Database<typeof schema>;

/** Build a Drizzle client around a D1 binding. Cheap — no pooling or lifecycle needed. */
export function createDb(d1: D1Database): Db {
	return drizzle(d1, { schema });
}

/**
 * Resolve the `DB` D1 binding for the current request. Read it from the SvelteKit
 * event, or pass an explicit `platform` (e.g. from a Worker handler). Unlike a TCP
 * connection, the binding is a per-request handle the runtime owns, so it can be used
 * directly for the whole request with no pool to manage.
 */
export function getDb(platform?: App.Platform): Db {
	const d1 = platform?.env?.DB ?? getRequestEvent().platform?.env?.DB;
	if (!d1) throw new Error('D1 binding "DB" is not available');
	return createDb(d1);
}

/** Lazy accessor mirroring the previous `db` export; resolves the binding on use. */
export const db = new Proxy({} as Db, {
	get(_target, property) {
		const scoped = getDb();
		const value = (scoped as unknown as Record<string | symbol, unknown>)[property];
		return typeof value === 'function' ? value.bind(scoped) : value;
	}
});
