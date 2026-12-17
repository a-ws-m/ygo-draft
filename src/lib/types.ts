/**
 * Client-side realtime types owned by the web client. The `DraftRoom` Durable
 * Object is the single source of truth: clients render from `state` and treat
 * `event` as informational only. The wire/state/action shapes live in
 * `worker/draft-engine.ts`; import them from there rather than mirroring.
 */

/** One hydrated card as the views consume it (rebuilt from a `WireCard` + the card map). */
export interface DraftCard {
	/** The cube row index; the engine keys every pick by it. */
	index: number;
	/** The D1 card id (used for image URLs). */
	id: number;
	name: string;
	type: string;
	apiData: {
		type: string;
		desc: string;
		race: string;
		atk?: number;
		def?: number;
		level?: number;
		attribute?: string;
		archetype?: string;
		rarity?: string;
	};
	imageUrl: string;
	smallImageUrl: string;
	quantity: number;
	custom_rarity: string | null;
	/** Attached cards this card brings with it, when it is a bundle parent. */
	bundle?: DraftCard[];
	/** True for the free cards every deck starts with. */
	isFree?: boolean;
	/** Present on an attached card: the parent pool index. */
	bundle_parent_index?: number | null;
}

/** A connected user shown in the lobby presence list. */
export type PresenceUser = {
	id: string;
	name: string;
	/** Profile picture fields, when the account has one (see `Avatar.svelte`). */
	pfp_card_id?: number | null;
	pfp_crop?: unknown;
};
