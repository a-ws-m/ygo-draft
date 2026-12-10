import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';
import { env } from '$env/dynamic/private';
import { dev } from '$app/environment';
import { getRequestEvent } from '$app/server';

/** Shape of the Cloudflare Hyperdrive binding (present only when deployed). */
type HyperdriveBinding = { connectionString: string };

export type Db = PostgresJsDatabase<typeof schema>;

/**
 * On Cloudflare the Worker reaches Postgres through the `HYPERDRIVE` binding, which
 * supplies a pooled connection string. Locally (and at build time, where there is no
 * request context) we fall back to `DATABASE_URL` from `.env`.
 *
 * Note that `wrangler dev` / `pnpm preview` run in workerd, which refuses outbound TCP
 * to `localhost` and private addresses — a Docker Postgres can only be reached from the
 * Node dev server (`pnpm dev`). To preview the built Worker against a local database,
 * give the Hyperdrive binding a `localConnectionString` pointing at the Docker host.
 */
function connectionString(): string {
	try {
		const platformEnv = getRequestEvent().platform?.env as Record<string, unknown> | undefined;
		const hyperdrive = platformEnv?.HYPERDRIVE as HyperdriveBinding | undefined;
		if (hyperdrive?.connectionString) return hyperdrive.connectionString;
	} catch {
		// No request context (build/prerender) — fall through to the local env var.
	}

	if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
	return env.DATABASE_URL;
}

function createDb(url: string): Db {
	// `max` stays small: Hyperdrive already pools connections to the origin, and the
	// free plan allows ~20 connections per configuration.
	//
	// `idle_timeout` matters: a pool is built per request (cached by request event)
	// and never explicitly ended, so without it every request leaves its sockets open
	// until the process dies — in Node dev that exhausts Postgres' slots, and a warm
	// Workers isolate would accumulate them too. postgres-js defaults to 0 (never).
	return drizzle(postgres(url, { max: 5, idle_timeout: 20 }), { schema });
}

/**
 * Connections must be created inside the request that uses them — a module-scope client
 * is unsupported on Workers (it fails in global scope and leaks across requests). So the
 * drizzle instance is built lazily on first use and cached per request; `db` below is a
 * thin proxy that hides that from every call site.
 */
const requestClients = new WeakMap<object, Db>();
let contextFreeDb: Db | null = null;

function currentDb(): Db {
	// Node dev can share a pool; per-request pools exhaust local Postgres during live reads.
	if (dev) {
		contextFreeDb ??= createDb(connectionString());
		return contextFreeDb;
	}
	try {
		const event = getRequestEvent();
		let scoped = requestClients.get(event);
		if (!scoped) {
			scoped = createDb(connectionString());
			requestClients.set(event, scoped);
		}
		return scoped;
	} catch {
		// No request context: build/prerender, or a script importing this module.
		contextFreeDb ??= createDb(connectionString());
		return contextFreeDb;
	}
}

export const db = new Proxy({} as Db, {
	get(_target, property) {
		const scoped = currentDb();
		const value = (scoped as unknown as Record<string | symbol, unknown>)[property];
		return typeof value === 'function' ? value.bind(scoped) : value;
	}
});
