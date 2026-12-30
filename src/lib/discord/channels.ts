/**
 * Private per-draft room management (Discord REST, via B0's `discordApi`).
 *
 * A room is a **private thread** inside one shared `#drafts` GUILD_TEXT channel, so
 * the guild's sidebar shows a single row instead of N one-off channels (threads
 * also don't count against the 500-channel limit). Access is granted per member
 * with thread-member adds rather than channel permission overwrites.
 *
 * The parent must be VISIBLE to participants: Discord requires VIEW_CHANNEL on the
 * parent to see *any* of its threads, even a directly-invited member. It therefore
 * allows `@everyone` VIEW but denies SEND_MESSAGES so it stays a container — and
 * SEND_MESSAGES is ignored inside threads, so drafting is unaffected. It also denies
 * both thread-creation bits, so members cannot open threads of their own; the bot
 * gets a member overwrite re-allowing them (the `@everyone` deny applies to the bot
 * too). Chatting inside a room is a thread-message write and is unaffected.
 */
import { discordApi } from './rest.ts';

// Permission bits (Discord developer docs, "Permissions"). BigInt because
// thread-creation bits are above bit 31, past JS's 32-bit bitwise operators.
const VIEW_CHANNEL = 1n << 10n;
const SEND_MESSAGES = 1n << 11n;
const EMBED_LINKS = 1n << 14n;
const ATTACH_FILES = 1n << 15n;
const READ_MESSAGE_HISTORY = 1n << 16n;
const MANAGE_THREADS = 1n << 34n;
const CREATE_PUBLIC_THREADS = 1n << 35n;
const CREATE_PRIVATE_THREADS = 1n << 36n;
const SEND_MESSAGES_IN_THREADS = 1n << 38n;
/** Overwrite `type`: 0 = role, 1 = member. */
const ROLE = 0;
const MEMBER = 1;

/** The shared parent channel's name; every room is a private thread in it. */
const PARENT_NAME = 'drafts';
/** Private-thread auto-archive (minutes). 7d so it can't fire inside our 24h room life. */
const AUTO_ARCHIVE_MINUTES = 10080;

/** Parent channel id per guild, cached for this isolate's lifetime. */
const parentChannelIds = new Map<string, string>();

/**
 * Create the private thread room for a draft and add its creator. Throws on a
 * non-2xx (the draft cannot proceed without a room). The thread id it returns is
 * what `discord_bindings.channel_id` stores.
 */
export async function createPrivateChannel(
	env: Env,
	guildId: string,
	args: { name: string; creatorSnowflake: string }
): Promise<{ channelId: string }> {
	const parentId = await findOrCreateParent(env, guildId);
	const res = await discordApi(env, `/channels/${parentId}/threads`, {
		method: 'POST',
		body: JSON.stringify({
			name: args.name,
			type: 12, // GUILD_PRIVATE_THREAD
			invitable: false,
			auto_archive_duration: AUTO_ARCHIVE_MINUTES
		})
	});
	if (!res.ok) throw new Error(`Discord createPrivateChannel in ${guildId} → ${res.status}`);
	const thread = (await res.json()) as { id: string };
	try {
		await addChannelMember(env, thread.id, args.creatorSnowflake);
	} catch (e) {
		await deleteChannel(env, thread.id); // best effort: don't leave a room the creator can't see
		throw e;
	}
	return { channelId: thread.id };
}

/** The guild's shared `#drafts` parent channel, found or created (and cached). */
async function findOrCreateParent(env: Env, guildId: string): Promise<string> {
	const cached = parentChannelIds.get(guildId);
	if (cached) return cached;

	const overwrites = parentOverwrites(env, guildId);
	const list = await discordApi(env, `/guilds/${guildId}/channels`);
	if (list.ok) {
		const channels = (await list.json()) as { id: string; name?: string; type?: number }[];
		const existing = channels.find((c) => c.name === PARENT_NAME && c.type === 0);
		if (existing) {
			parentChannelIds.set(guildId, existing.id);
			await repairParent(env, guildId, existing.id, overwrites);
			return existing.id;
		}
	}

	const res = await discordApi(env, `/guilds/${guildId}/channels`, {
		method: 'POST',
		body: JSON.stringify({
			name: PARENT_NAME,
			type: 0, // GUILD_TEXT: private threads may only be created in a text channel
			permission_overwrites: overwrites
		})
	});
	if (!res.ok) throw new Error(`Discord createParentChannel in ${guildId} → ${res.status}`);
	const channel = (await res.json()) as { id: string };
	parentChannelIds.set(guildId, channel.id);
	return channel.id;
}

/**
 * The parent's overwrite set: `@everyone` may view but not send or open threads,
 * while the bot's own member overwrite re-allows sending and (private) thread
 * creation — the `@everyone` deny would otherwise apply to the bot too.
 */
function parentOverwrites(env: Env, guildId: string) {
	return [
		{
			id: guildId,
			type: ROLE,
			allow: String(VIEW_CHANNEL),
			deny: String(SEND_MESSAGES | CREATE_PUBLIC_THREADS | CREATE_PRIVATE_THREADS)
		},
		{
			// A bot's user id equals its application id.
			id: env.DISCORD_CLIENT_ID,
			type: MEMBER,
			allow: String(
				VIEW_CHANNEL |
					SEND_MESSAGES |
					CREATE_PRIVATE_THREADS |
					MANAGE_THREADS |
					SEND_MESSAGES_IN_THREADS |
					EMBED_LINKS |
					ATTACH_FILES |
					READ_MESSAGE_HISTORY
			)
		}
	];
}

/**
 * Bring an existing `#drafts` parent (created by an older deploy with weaker
 * overwrites) up to the current set. The same PATCH every time is idempotent, and
 * it runs at most once per isolate (the parent id is cached). Best-effort: a failed
 * repair is logged once and never breaks draft creation.
 */
async function repairParent(
	env: Env,
	guildId: string,
	parentId: string,
	overwrites: ReturnType<typeof parentOverwrites>
): Promise<void> {
	try {
		const res = await discordApi(env, `/channels/${parentId}`, {
			method: 'PATCH',
			body: JSON.stringify({ permission_overwrites: overwrites })
		});
		if (!res.ok) {
			console.warn(
				`Discord: could not repair #${PARENT_NAME} overwrites in ${guildId} → ${res.status}`
			);
		}
	} catch (e) {
		console.warn(`Discord: could not repair #${PARENT_NAME} overwrites in ${guildId}`, e);
	}
}

/** Add one member to the room's private thread. Throws on a non-2xx. */
export async function addChannelMember(
	env: Env,
	threadId: string,
	userSnowflake: string
): Promise<void> {
	const res = await discordApi(env, `/channels/${threadId}/thread-members/${userSnowflake}`, {
		method: 'PUT'
	});
	if (!res.ok) {
		throw new Error(`Discord addChannelMember ${threadId}/${userSnowflake} → ${res.status}`);
	}
}

/** Remove one member from the room's private thread (best effort). */
export async function removeChannelMember(
	env: Env,
	threadId: string,
	userSnowflake: string
): Promise<void> {
	const res = await discordApi(env, `/channels/${threadId}/thread-members/${userSnowflake}`, {
		method: 'DELETE'
	});
	if (!res.ok && res.status !== 404)
		throw new Error(`Discord removeChannelMember ${threadId}/${userSnowflake} → ${res.status}`);
}

/** Delete the room (a thread). `true` on success or if it was already gone (404). */
export async function deleteChannel(env: Env, channelId: string): Promise<boolean> {
	const res = await discordApi(env, `/channels/${channelId}`, { method: 'DELETE' });
	return res.ok || res.status === 404;
}
