import {
	InteractionResponseType,
	MessageFlags,
	type InteractionCallbackData,
	type InteractionResponse
} from './types.ts';

/** Acknowledge a PING (type 1) with a PONG. */
export function pong(): Response {
	return Response.json({ type: InteractionResponseType.PONG } satisfies InteractionResponse);
}

/** Reply to an interaction immediately (type 4), optionally ephemeral. */
export function channelMessage(
	data: InteractionCallbackData,
	opts: { ephemeral?: boolean } = {}
): Response {
	const body: InteractionResponse = {
		type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
		data: opts.ephemeral ? { ...data, flags: (data.flags ?? 0) | MessageFlags.EPHEMERAL } : data
	};
	return Response.json(body);
}

/**
 * Defer the reply (type 5) so slow work can finish within the 3s window, then
 * `editOriginal`. A defer may carry ONLY the EPHEMERAL flag — the
 * IS_COMPONENTS_V2 flag belongs on the later `PATCH …/@original`.
 */
export function deferredMessage(ephemeral = false): Response {
	const body: InteractionResponse = {
		type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE
	};
	if (ephemeral) body.data = { flags: MessageFlags.EPHEMERAL };
	return Response.json(body);
}

/** Reply with a private (ephemeral) text message. */
export function ephemeralMessage(content: string): Response {
	return Response.json({
		type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
		data: { content, flags: MessageFlags.EPHEMERAL }
	} satisfies InteractionResponse);
}
