import { waitUntil } from 'cloudflare:workers';
import { DISCORD_CLIENT_ID, DISCORD_PUBLIC_KEY } from '$app/env/private';
import { getDb } from '#lib/server/db/index.ts';
import { deferredMessage, ephemeralMessage, pong } from '#lib/discord/respond.ts';
import { recordError } from '#lib/discord/diagnostics.ts';
import {
	InteractionResponseType,
	InteractionType,
	type DiscordInteraction
} from '#lib/discord/types.ts';
import {
	handleAutocomplete,
	handleDeferred,
	handleInline,
	planInteraction
} from '#lib/discord/handlers.ts';
import { verifyDiscordSignature } from '#lib/discord/verify.ts';

export const prerender = false;

/**
 * Discord interactions endpoint. Verifies the Ed25519 signature over the RAW
 * body, answers PING and DMs inline, and otherwise dispatches into `handlers`.
 * Slow operations defer (type 5/6) and finish through `waitUntil`, so the 3s
 * ack deadline is never missed.
 */
export const POST = async ({ request }) => {
	const raw = await request.text();
	const signature = request.headers.get('x-signature-ed25519') ?? '';
	const timestamp = request.headers.get('x-signature-timestamp') ?? '';
	if (
		!DISCORD_PUBLIC_KEY ||
		!(await verifyDiscordSignature(DISCORD_PUBLIC_KEY, signature, timestamp, raw))
	)
		return new Response('Invalid request signature', { status: 401 });

	let interaction: DiscordInteraction;
	try {
		interaction = JSON.parse(raw) as DiscordInteraction;
	} catch {
		return new Response('Bad request', { status: 400 });
	}

	if (interaction.type === InteractionType.PING) return pong();
	// Autocomplete answers type 8 inline (before the DM/defer paths, which return
	// the wrong shape for it).
	if (interaction.type === InteractionType.AUTOCOMPLETE) return handleAutocomplete(interaction);
	// A guild is required for commands, but a **component** interaction is
	// self-routing via its `custom_id` (the draftId) and is also delivered for a
	// bot DM — so it must pass even without `guild_id`.
	if (!interaction.guild_id && interaction.type !== InteractionType.MESSAGE_COMPONENT)
		return ephemeralMessage('This bot only works in servers.');

	const applicationId = DISCORD_CLIENT_ID;
	if (!applicationId) return ephemeralMessage('The bot is not configured.');

	const plan = planInteraction(interaction);
	if (plan === 'inline') {
		// Always answer: an unrecognized interaction or a thrown handler must not
		// become a 500 (the user would see "interaction failed").
		try {
			return (
				(await handleInline(interaction, applicationId)) ??
				ephemeralMessage('Something went wrong. Please try again.')
			);
		} catch (e) {
			console.error('Discord inline handler failed', e);
			try {
				await recordError(getDb(), 'inline', e, {
					subcommand: interaction.data?.options?.[0]?.name,
					customId: interaction.data?.custom_id
				});
			} catch (diag) {
				console.error('Discord diagnostics failed', diag);
			}
			return ephemeralMessage('Something went wrong. Please try again.');
		}
	}

	waitUntil(handleDeferred(interaction, applicationId));
	if (plan === 'defer-update')
		return Response.json({ type: InteractionResponseType.DEFERRED_UPDATE_MESSAGE });
	return deferredMessage(plan === 'defer-ephemeral');
};
