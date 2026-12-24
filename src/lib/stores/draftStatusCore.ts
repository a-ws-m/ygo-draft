export type DraftStatusTone = 'neutral' | 'info' | 'success' | 'warning';

export interface DraftStatusMessage {
	text: string;
	tone: DraftStatusTone;
}

export interface OwnedDraftStatus extends DraftStatusMessage {
	owner: symbol;
}

/**
 * Ownership-checked transition for the shared draft status slot.
 *
 * A view may publish its own message at any time, but a `null` (clear) from a
 * different owner is ignored: a view that unmounts after a newer one mounted must
 * not wipe the newer message.
 */
export function nextDraftStatus(
	current: OwnedDraftStatus | null,
	owner: symbol,
	message: DraftStatusMessage | null
): OwnedDraftStatus | null {
	if (!message) return current?.owner === owner ? null : current;
	return { owner, ...message };
}
