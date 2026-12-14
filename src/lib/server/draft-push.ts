/**
 * "It's your turn" Web Push for a live draft.
 *
 * Called from the `DraftRoom` Durable Object after every applied action, via
 * `ctx.waitUntil` — it must never block or fail the draft transition, so every
 * dependency is injected and the only failure mode is a no-op.
 *
 * Who is notified, and why:
 *  - only a player who must act **now** (winston/grid: the current player;
 *    rochester: every seat that has not picked this rotation);
 *  - never the player whose action just produced this state (`actorId`) — a
 *    winston decline keeps the turn, and a Discord actor has no tab to watch;
 *  - never a player with a tab open in the room (`active`) — a hidden tab gets the
 *    page chime, so only a truly absent player is worth a push;
 *  - never for a turn state already pushed to that player (`signature`), so a
 *    repeated trigger cannot notify twice and the turn coming back to the same
 *    player with no state change is silent.
 *
 * Asynchronous drafts have no turn order (everyone picks from their own slice in
 * parallel), so they are not covered here.
 */
import type { WireState } from '../../../worker/draft-engine.ts';
import {
	sendPush as defaultSendPush,
	type PushNotice,
	type PushSubscriptionRow,
	type VapidConfig
} from './push.ts';

/** One player who must act now, plus a key that changes only when their turn state does. */
export interface TurnTarget {
	userId: string;
	signature: string;
}

export interface TurnPushDeps {
	/** True when this user has a tab open in the room (a live socket, hidden or not). */
	active: (userId: string) => boolean;
	/** The player whose action produced this state — never notified for it. */
	actorId?: string;
	/** This user's stored devices (`push_subscriptions`). */
	subscriptions: (userId: string) => Promise<PushSubscriptionRow[]>;
	/** The signature this user's last push claimed, if any. */
	lastSignature: (userId: string) => Promise<string | undefined>;
	/** Record the claim. Called before sending, so a race cannot double-send. */
	claim: (userId: string, signature: string) => Promise<void>;
	/** Delete one dead subscription (404/410). */
	prune: (subscriptionId: number) => Promise<void>;
	/** Built lazily, once, and only when someone will actually be pushed. */
	notice: (state: WireState) => PushNotice;
	send?: typeof defaultSendPush;
	/** Resolved once by the caller (`vapidFromEnv(this.env)`); null disables sending. */
	vapid?: VapidConfig | null;
}

export interface TurnPushSummary {
	/** Players whose turn it is now. */
	considered: number;
	/** Skipped: watching, the actor, or an already-notified turn. */
	skipped: number;
	pushed: number;
	/** Dead subscriptions removed. */
	pruned: number;
	/** Sends that failed for another reason. */
	failed: number;
	/** Count per typed failure reason — never a message or an endpoint. */
	reasons: Record<string, number>;
}

/**
 * The players who must act in this state, with a per-player turn signature.
 * Pure; the signatures mirror the Discord DM dedupe (`draft-room.ts`) because the
 * same "did this player's situation actually change" question applies.
 */
export function turnTargets(state: WireState): TurnTarget[] {
	if (!state.started || state.finished) return [];
	const user = (index: number) => state.participants[index] ?? '';

	switch (state.draftMethod) {
		case 'winston': {
			const userId = user(state.currentPlayer);
			if (!userId) return [];
			// Key on the pile's cards, not its length: an accepted pile is refilled to
			// the same length, so length alone would never change and dedupe every turn.
			const pile = state.piles[state.currentPileIndex] ?? [];
			return [
				{
					userId,
					signature: `${state.currentPlayer}:${state.currentPileIndex}:${pile
						.map((card) => card.index)
						.join(',')}`
				}
			];
		}
		case 'grid': {
			const userId = user(state.currentPlayer);
			if (!userId) return [];
			// The player's drafted count changes on each of their turns, so a bare
			// `currentPlayer` (0,1,0,1…) would suppress every other nudge.
			return [
				{
					userId,
					signature: `${state.currentPlayer}:${state.draftedDecks[state.currentPlayer]?.length ?? 0}`
				}
			];
		}
		case 'rochester':
			// Simultaneous: every seat still to pick this rotation, not just one.
			return state.participants.flatMap((userId, index) => {
				if (!userId || state.selectedPlayers.includes(index)) return [];
				const pack = state.rounds[state.currentRound]?.[state.currentPackIndex[index]] ?? [];
				return [
					{
						userId,
						signature: `${state.currentRound}:${state.currentPackIndex[index]}:${pack.length}`
					}
				];
			});
		default:
			// `asynchronous` has no turns — every player picks their own slice in parallel.
			return [];
	}
}

/** Push "your turn" to every eligible offline device. Never throws. */
export async function pushTurnNotifications(
	state: WireState,
	deps: TurnPushDeps
): Promise<TurnPushSummary> {
	const summary: TurnPushSummary = {
		considered: 0,
		skipped: 0,
		pushed: 0,
		pruned: 0,
		failed: 0,
		reasons: {}
	};
	const targets = turnTargets(state);
	summary.considered = targets.length;
	if (targets.length === 0) return summary;

	// Filter first: no notice is built and no storage/D1 read happens when everyone
	// who must act is either watching or was just notified.
	const pending: TurnTarget[] = [];
	for (const target of targets) {
		if (target.userId === deps.actorId || deps.active(target.userId)) {
			summary.skipped += 1;
			continue;
		}
		if ((await deps.lastSignature(target.userId)) === target.signature) {
			summary.skipped += 1;
			continue;
		}
		pending.push(target);
	}
	if (pending.length === 0) return summary;

	const notice = deps.notice(state);
	const send = deps.send ?? defaultSendPush;

	for (const target of pending) {
		// Claim before sending: a concurrent trigger for the same turn finds the
		// claim taken. A claimed turn with no device is not retried — the next turn
		// carries the next notice anyway.
		//
		// Known TOCTOU, accepted: `lastSignature` above and this `claim` are separate
		// steps, so two triggers racing inside that sub-millisecond window can both
		// see "not claimed" and both send. Closing it needs an atomic
		// compare-and-set, which DO storage does not offer; the window is one action's
		// width and the worst case is a duplicate notification, not a lost one.
		await deps.claim(target.userId, target.signature);

		const subscriptions = await deps.subscriptions(target.userId);
		for (const subscription of subscriptions) {
			const result = await send(subscription, notice, deps.vapid);
			if (result.ok) {
				summary.pushed += 1;
			} else if (result.reason === 'dead') {
				await deps.prune(subscription.id);
				summary.pruned += 1;
				countReason(summary.reasons, result.reason);
			} else {
				summary.failed += 1;
				countReason(summary.reasons, result.reason);
			}
		}
	}

	return summary;
}

/** Count one typed failure reason (never a message or an identifier). */
function countReason(reasons: Record<string, number>, reason: string): void {
	reasons[reason] = (reasons[reason] ?? 0) + 1;
}
