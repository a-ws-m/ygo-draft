/** Minimal card shape the exporters need: passcode, copies, and type routing. */
export type DeckCard = { id: number; quantity?: number; apiData: { type: string } };

/**
 * Converts a cube of Yu-Gi-Oh cards to YDK format
 * YDK format has sections for main deck, extra deck, and side deck
 */
export function convertToYdk(
	cube: DeckCard[],
	side: DeckCard[] = [],
	extraDeck?: DeckCard[]
): string {
	const { main, extra } = deckPasscodes(cube, extraDeck);

	// YDK file header
	let ydkContent = '#created by YGO Draft\n';
	ydkContent += '#main\n';

	main.forEach((id) => {
		ydkContent += `${id}\n`;
	});

	ydkContent += '#extra\n';
	extra.forEach((id) => {
		ydkContent += `${id}\n`;
	});

	const sideIds = flatPasscodes(side);
	if (sideIds.length > 0) {
		ydkContent += '!side\n';
		sideIds.forEach((id) => {
			ydkContent += `${id}\n`;
		});
	}

	return ydkContent;
}

/**
 * The `.ydk` and `ydke://` exporters share this deck→passcode split: each card's
 * `id` repeated `quantity` times, routed to `extra` for Extra Deck monster types.
 * A draft has no side deck.
 */
function deckPasscodes(
	deck: DeckCard[],
	extraDeck?: DeckCard[]
): { main: number[]; extra: number[] } {
	// An explicit Extra Deck wins: the deck reviewer assigns the piles itself, so
	// type inference is only the fallback for callers that have no pile state.
	if (extraDeck) return { main: flatPasscodes(deck), extra: flatPasscodes(extraDeck) };

	const main: number[] = [];
	const extra: number[] = [];
	deck.forEach((card) => {
		const target = isExtraDeckCard(card) ? extra : main;
		const quantity = card.quantity || 1;
		for (let i = 0; i < quantity; i++) target.push(card.id);
	});
	return { main, extra };
}

/** Side-deck passcodes are flat: every card goes to `!side`, including Extra Deck types. */
function flatPasscodes(deck: DeckCard[]): number[] {
	const ids: number[] = [];
	deck.forEach((card) => {
		const quantity = card.quantity || 1;
		for (let i = 0; i < quantity; i++) ids.push(card.id);
	});
	return ids;
}

/** One YDKE section: `ids` as uint32 little-endian bytes, base64-encoded. `''` when empty. */
function encodeSection(ids: number[]): string {
	const bytes = new Uint8Array(ids.length * 4);
	const view = new DataView(bytes.buffer);
	ids.forEach((id, i) => view.setUint32(i * 4, id, true));
	let binary = '';
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary);
}

/**
 * A `ydke://` deck code: base64 of the passcodes (uint32 little-endian) with the
 * main / extra / side lists each terminated by `!`. This is the string dueling clients import.
 */
export function toYdke(deck: DeckCard[], side: DeckCard[] = [], extraDeck?: DeckCard[]): string {
	const { main, extra } = deckPasscodes(deck, extraDeck);
	return `ydke://${encodeSection(main)}!${encodeSection(extra)}!${encodeSection(flatPasscodes(side))}!`;
}

/**
 * Determines if a card belongs in the Extra Deck
 */
export function isExtraDeckCard(card: DeckCard): boolean {
	// Get the card type from the apiData
	const cardType = card.apiData.type.toLowerCase();

	// These types go in the Extra Deck. Pendulum monsters are Main Deck cards
	// unless they are also Fusion/Synchro/Xyz/Link, which match above.
	return (
		cardType.includes('fusion') ||
		cardType.includes('synchro') ||
		cardType.includes('xyz') ||
		cardType.includes('link')
	);
}

/**
 * Local filesystem-safe timestamp: YYYY-MM-DD-HHmm (no colons — illegal on Windows).
 * Shared with the CSV export so both downloads stamp the same way.
 */
export function localTimestamp(date: Date = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return (
		`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
		`-${pad(date.getHours())}${pad(date.getMinutes())}`
	);
}

/**
 * Triggers a download of the YDK file
 */
export function downloadYdkFile(
	ydkContent: string,
	filename: string = `ygo-draft-deck-${localTimestamp()}.ydk`
): void {
	const blob = new Blob([ydkContent], { type: 'text/plain' });
	const url = URL.createObjectURL(blob);

	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();

	// Clean up
	setTimeout(() => {
		document.body.removeChild(a);
		URL.revokeObjectURL(url);
	}, 0);
}
