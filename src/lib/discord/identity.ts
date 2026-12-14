import { and, eq } from 'drizzle-orm';
import type { Db } from '#lib/server/db/index.ts';
import { account } from '#lib/server/db/schema.ts';

/**
 * Map a Discord snowflake to the app user id it is linked to, via the `account`
 * row created by the better-auth Discord provider. `null` when unlinked.
 */
export async function resolveDiscordUser(db: Db, discordUserId: string): Promise<string | null> {
	const [row] = await db
		.select({ userId: account.userId })
		.from(account)
		.where(and(eq(account.providerId, 'discord'), eq(account.accountId, discordUserId)))
		.limit(1);
	return row?.userId ?? null;
}

/** Reverse of {@link resolveDiscordUser}: the linked Discord snowflake for an app user. */
export async function discordUserIdFor(db: Db, userId: string): Promise<string | null> {
	const [row] = await db
		.select({ accountId: account.accountId })
		.from(account)
		.where(and(eq(account.providerId, 'discord'), eq(account.userId, userId)))
		.limit(1);
	return row?.accountId ?? null;
}
