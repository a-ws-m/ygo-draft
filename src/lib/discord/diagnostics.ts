/**
 * Durable Discord diagnostics. Discord's interaction path runs inside
 * `waitUntil`, whose logs aren't reliably captured in `wrangler tail`, and an
 * outbound `discord.com` call is invisible there — so a stall leaves Discord
 * "thinking" with no evidence. These helpers persist a last-known breadcrumb and
 * last error to the `meta` key/value table; every write is wrapped so
 * diagnostics can never break the interaction they instrument.
 */
import type { Db } from '#lib/server/db/index.ts';
import { meta } from '#lib/server/db/schema.ts';

/** Upsert one `meta` row, swallowing any failure. `build` runs inside the guard. */
async function safeWrite(db: Db, key: string, build: () => string): Promise<void> {
	try {
		const value = build();
		await db
			.insert(meta)
			.values({ key, value })
			.onConflictDoUpdate({ target: meta.key, set: { value } });
	} catch (e) {
		console.error(`Discord diagnostics write failed (${key})`, e);
	}
}

/** Record the last reached stage: `meta.discord_stage`. Never throws. */
export async function recordStage(
	db: Db,
	stage: string,
	detail: Record<string, unknown> = {}
): Promise<void> {
	await safeWrite(db, 'discord_stage', () =>
		JSON.stringify({ at: new Date().toISOString(), stage, ...detail })
	);
}

/** Record the last error: `meta.discord_last_error`. Never throws. */
export async function recordError(
	db: Db,
	kind: string,
	error: unknown,
	detail: Record<string, unknown> = {}
): Promise<void> {
	await safeWrite(db, 'discord_last_error', () =>
		JSON.stringify({
			at: new Date().toISOString(),
			kind,
			message: error instanceof Error ? error.message : String(error),
			stack: (error instanceof Error ? (error.stack ?? '') : '').slice(0, 1500),
			...detail
		})
	);
}
