import { untrack } from 'svelte';
import {
	nextDraftStatus,
	type DraftStatusMessage,
	type OwnedDraftStatus
} from './draftStatusCore.ts';

export type { DraftStatusMessage, DraftStatusTone } from './draftStatusCore.ts';

// UI-only: the active draft view owns the slot while it is mounted. Kept out of
// `draftStore` so it never leaks into the wire state or `resetDraftStore()`.
let current = $state<OwnedDraftStatus | null>(null);

export const draftStatus = {
	get current(): OwnedDraftStatus | null {
		return current;
	}
};

// Callers publish from `$effect`s; the previous value must not become a
// dependency, or writing the slot would retrigger the publishing effect forever.
export function setDraftStatus(owner: symbol, message: DraftStatusMessage | null) {
	current = nextDraftStatus(
		untrack(() => current),
		owner,
		message
	);
}

export function clearDraftStatus(owner: symbol) {
	current = nextDraftStatus(
		untrack(() => current),
		owner,
		null
	);
}
