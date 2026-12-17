import * as api from '#lib/api/index.ts';
import type { CubeInput, DraftInput } from '#lib/api/index.ts';
import { selectArchetypePool, type ArchetypeCollationLevel } from './archetypeCollation.ts';

/**
 * Shuffles an array in place using the Fisher-Yates algorithm.
 * @param array - The array to shuffle.
 * @returns The shuffled array.
 */
function shuffleArray<T>(array: T[]): T[] {
	for (let i = array.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[array[i], array[j]] = [array[j], array[i]]; // Swap elements
	}
	return array;
}

/**
 * Interface for rarity distribution settings
 */
interface RarityDistribution {
	// Fixed count settings
	commonPerPack: number;
	rarePerPack: number;
	superRarePerPack: number;
	ultraRarePerPack: number;

	// Rate-based settings (percentages)
	useRarityRates?: boolean;
	commonRate?: number;
	rareRate?: number;
	superRareRate?: number;
	ultraRareRate?: number;
}

/** One expanded cube entry before it is reduced to a `CubeInput`. */
interface ExpandedCube {
	card_id: number;
	apiData: any;
	custom_rarity?: string | null;
	index?: number;
	/** The source row's index, used to remap attached children after shuffling. */
	sourceIndex?: number;
	/** One token per expanded parent copy. */
	sourceKey?: string;
}

/**
 * Creates a new draft through the `/api` boundary and assigns shuffled indexes to the cube cards.
 * @param draftMethod - The drafting method (e.g., "winston", "rochester", "grid", or "asynchronous").
 * @param poolSize - The size of the card pool.
 * @param numberOfPlayers - The number of players in the draft.
 * @param cube - The cube data (array of cards).
 * @param numberOfPiles - The number of piles for winston draft, grid size for grid draft, or picks per pack for asynchronous draft.
 * @param packSize - The pack size for rochester or asynchronous draft.
 * @param extraDeckAtEnd - Whether to move extra deck cards to the end of the pool.
 * @param rarityDistribution - Optional settings for rarity distribution in packs.
 * @param drafted_deck_size - The target number of cards each player should draft.
 * @param picksPerPack - Optional parameter for asynchronous draft
 * @param allowOverlap - Whether to allow overlap in player packs for asynchronous draft
 * @param sourceCubeId - Public cube this draft launches from, when opened from one
 * @param showAllDecks - Whether the results screen shows every player's deck
 * @param name - Optional draft label (trimmed/capped server-side)
 * @param advertise - Whether to announce the draft in the Discord #lfg channel
 * @param archetypeCollation - Optional archetype-aware collation level (overrides rarity shaping)
 * @returns A promise that resolves with the draft ID.
 */
export async function createDraft(
	draftMethod: string,
	poolSize: number,
	numberOfPlayers: number,
	cube: {
		id: number;
		name: string;
		quantity: number;
		type: string;
		imageUrl: string;
		smallImageUrl: string;
		apiData: any;
		custom_rarity?: string;
		index?: number;
		bundle_parent_index?: number | null;
		is_free?: boolean;
	}[],
	numberOfPiles: number = 3,
	packSize: number = 5,
	extraDeckAtEnd: boolean = false,
	rarityDistribution: RarityDistribution | null = null,
	drafted_deck_size?: number, // Parameter for draft deck size
	picksPerPack?: number, // Optional parameter for asynchronous draft
	allowOverlap: boolean = false, // New parameter for allowing overlap in player packs
	sourceCubeId?: string, // Public cube this draft launches from, when opened from one
	showAllDecks: boolean = false, // Show every player's deck on the results screen
	name?: string, // Optional draft label
	advertise?: boolean, // Announce the draft in the Discord #lfg channel
	fairRochesterOrder = false,
	archetypeCollation: ArchetypeCollationLevel | null = null,
	bundleSkipTurn = false
): Promise<string> {
	try {
		const { draft, cubes } = buildDraftPayload(cube, {
			draftMethod,
			poolSize,
			numberOfPlayers,
			numberOfPiles,
			packSize,
			extraDeckAtEnd,
			rarityDistribution,
			draftedDeckSize: drafted_deck_size,
			picksPerPack,
			allowOverlap,
			showAllDecks,
			fairRochesterOrder,
			bundleSkipTurn,
			name,
			sourceCubeId,
			archetypeCollation
		});

		const id = await api.createDraft(draft, cubes, advertise);

		console.log(
			`Draft and cube successfully created for ${draftMethod} draft with ${poolSize} cards.`
		);
		return id;
	} catch (error) {
		console.error('Error creating draft:', error);
		throw error;
	}
}

/** The creator options that shape a draft's payload (the web form and the bot both build one). */
export interface DraftPayloadInput {
	draftMethod: string;
	poolSize: number;
	numberOfPlayers: number;
	numberOfPiles?: number;
	packSize?: number;
	extraDeckAtEnd?: boolean;
	rarityDistribution?: RarityDistribution | null;
	draftedDeckSize?: number;
	picksPerPack?: number;
	allowOverlap?: boolean;
	showAllDecks?: boolean;
	fairRochesterOrder?: boolean;
	bundleSkipTurn?: boolean;
	name?: string;
	sourceCubeId?: string;
	archetypeCollation?: ArchetypeCollationLevel | null;
	random?: () => number;
}

/**
 * Builds the `{ draft, cubes }` payload — card expansion by quantity, rarity /
 * extra-deck shaping, shuffled indexes — shared by the web form and the Discord
 * bot so the same cube drafts the same way on either.
 */
export function buildDraftPayload(
	cube: {
		id: number;
		quantity: number;
		apiData?: any;
		custom_rarity?: string | null;
		index?: number;
		bundle_parent_index?: number | null;
		is_free?: boolean;
	}[],
	opts: DraftPayloadInput
): { draft: DraftInput; cubes: CubeInput[] } {
	const {
		draftMethod,
		poolSize,
		numberOfPlayers,
		numberOfPiles = 3,
		packSize = 5,
		extraDeckAtEnd = false,
		rarityDistribution = null,
		draftedDeckSize,
		picksPerPack,
		allowOverlap = false,
		showAllDecks = false,
		fairRochesterOrder,
		bundleSkipTurn,
		name,
		sourceCubeId,
		archetypeCollation = null,
		random = Math.random
	} = opts;

	// Split roles first: only pool rows are shuffled/dealt. Attached rows travel
	// with their parent copy; free rows are one global set.
	const poolCards: typeof cube = [];
	const attachedByParent = new Map<number, typeof cube>();
	const freeCards: typeof cube = [];
	for (const card of cube) {
		if (card.is_free) freeCards.push(card);
		else if (card.bundle_parent_index != null) {
			const list = attachedByParent.get(card.bundle_parent_index) ?? [];
			list.push(card);
			attachedByParent.set(card.bundle_parent_index, list);
		} else poolCards.push(card);
	}

	// Expand pool rows by quantity. Each copy keeps its source index so attached
	// rows can be remapped to the copy's assigned index after shuffling.
	const expandedCube: ExpandedCube[] = [];
	for (const card of poolCards) {
		for (let i = 0; i < card.quantity; i++) {
			expandedCube.push({
				card_id: card.id,
				apiData: card.apiData,
				custom_rarity: card.custom_rarity,
				sourceIndex: card.index,
				sourceKey: `${card.index ?? card.id}:${i}`
			});
		}
	}

	let cubeWithIndexes: ExpandedCube[];

	if (draftMethod === 'asynchronous' && allowOverlap) {
		// For async drafts with overlap, create a separate pool for each player.
		// Each pool remaps its own parent copies, so one player's children never
		// point at another player's copy of the same card.
		const playerPoolSize = Math.floor(poolSize / numberOfPlayers);
		cubeWithIndexes = [];
		let currentIndex = 0;

		for (let playerIndex = 0; playerIndex < numberOfPlayers; playerIndex++) {
			const limitedPlayerCube = processCardPool(
				[...expandedCube],
				rarityDistribution,
				packSize,
				1,
				playerPoolSize,
				extraDeckAtEnd,
				draftMethod,
				archetypeCollation,
				random
			);

			const playerCubeWithIndexes = limitedPlayerCube.map((entry, idx) => ({
				...entry,
				index: currentIndex + idx
			}));

			cubeWithIndexes = [...cubeWithIndexes, ...playerCubeWithIndexes];
			currentIndex += playerPoolSize;
		}

		console.log(
			`Async draft with overlap: Created ${numberOfPlayers} separate pools of ${playerPoolSize} cards each.`
		);
	} else {
		const limitedCube = processCardPool(
			expandedCube,
			rarityDistribution,
			packSize,
			numberOfPlayers,
			poolSize,
			extraDeckAtEnd,
			draftMethod,
			archetypeCollation,
			random
		);
		cubeWithIndexes = limitedCube.map((entry, index) => ({ ...entry, index }));
	}

	// Reduce pool rows to the wire shape; the server fills owner/picked.
	const cubes: CubeInput[] = cubeWithIndexes.map((entry) => ({
		card_id: entry.card_id,
		index: entry.index as number,
		custom_rarity: entry.custom_rarity ?? null
	}));

	// Attached rows come after every pool row, one set per assigned parent copy.
	let nextIndex =
		cubeWithIndexes.reduce((max, entry) => Math.max(max, entry.index as number), -1) + 1;
	for (const parent of cubeWithIndexes) {
		const attached =
			parent.sourceIndex == null ? undefined : attachedByParent.get(parent.sourceIndex);
		if (!attached) continue;
		for (const child of attached) {
			for (let i = 0; i < child.quantity; i++) {
				cubes.push({
					card_id: child.id,
					index: nextIndex++,
					custom_rarity: child.custom_rarity ?? null,
					bundle_parent_index: parent.index as number
				});
			}
		}
	}

	// Free rows are a single global set (even for overlap): every player receives
	// them, but they are never duplicated per pool.
	for (const card of freeCards) {
		for (let i = 0; i < card.quantity; i++) {
			cubes.push({
				card_id: card.id,
				index: nextIndex++,
				custom_rarity: card.custom_rarity ?? null,
				is_free: true
			});
		}
	}

	const draft: DraftInput = {
		draft_method: draftMethod,
		pool_size: poolSize,
		number_of_players: numberOfPlayers,
		number_of_piles: numberOfPiles,
		pack_size: packSize,
		drafted_deck_size: draftedDeckSize ?? null,
		picks_per_pack: draftMethod === 'asynchronous' ? picksPerPack : undefined,
		show_all_decks: showAllDecks,
		fair_rochester_order: fairRochesterOrder || undefined,
		bundle_skip_turn: bundleSkipTurn || undefined,
		// `undefined` is dropped by JSON.stringify, so the body is unchanged when absent.
		name: name || undefined,
		source_cube_id: sourceCubeId
	};

	return { draft, cubes };
}

/**
 * Processes a card pool by applying shuffling, rarity distribution, and extra deck handling
 * @param cardPool - The pool of cards to process
 * @param rarityDistribution - Optional rarity distribution settings
 * @param packSize - Size of packs for rarity distribution
 * @param numberOfPlayers - Number of players for rarity distribution
 * @param poolSize - Maximum size to limit the card pool
 * @param extraDeckAtEnd - Whether to move extra deck cards to the end
 * @param draftMethod - The drafting method being used
 * @param archetypeCollation - Optional archetype-aware collation (wins over rarity shaping)
 * @param random - RNG used by the archetype collation (injectable for tests)
 * @returns Processed card pool
 */
function processCardPool(
	cardPool: any[],
	rarityDistribution: RarityDistribution | null,
	packSize: number,
	numberOfPlayers: number,
	poolSize: number,
	extraDeckAtEnd: boolean,
	draftMethod: string,
	archetypeCollation: ArchetypeCollationLevel | null = null,
	random: () => number = Math.random
): any[] {
	let processedPool = cardPool;

	// Archetype and rarity collation are mutually exclusive; archetype wins if both are set.
	if (archetypeCollation) {
		processedPool = selectArchetypePool(processedPool, poolSize, archetypeCollation, random);
		console.log(`Collated cards by archetype (${archetypeCollation}) for ${draftMethod} draft.`);
	} else if (
		(draftMethod === 'rochester' || draftMethod === 'asynchronous') &&
		rarityDistribution
	) {
		processedPool = organizeCardsByRarity(
			processedPool,
			rarityDistribution,
			packSize,
			numberOfPlayers,
			poolSize
		);
		console.log('Organized cards by rarity for Rochester or Asynchronous draft.');
	} else {
		processedPool = shuffleArray(processedPool);
	}

	// Limit to the specified pool size
	let limitedPool = processedPool.slice(0, poolSize);

	// Handle extra deck cards
	if (extraDeckAtEnd) {
		// Separate main deck and extra deck cards
		const mainDeckCards = [];
		const extraDeckCards = [];

		for (const entry of limitedPool) {
			if (isExtraDeckCard(entry.apiData)) {
				extraDeckCards.push(entry);
			} else {
				mainDeckCards.push(entry);
			}
		}

		// Combine them with extra deck at the end
		limitedPool = [...mainDeckCards, ...extraDeckCards];
		console.log(
			`Rearranged ${extraDeckCards.length} extra deck cards to end of pool for ${draftMethod} draft.`
		);
	}

	return limitedPool;
}

/**
 * Organizes cards by rarity to ensure the correct distribution in packs
 * @param cards - The expanded card array
 * @param rarityDistribution - The settings for rarity distribution
 * @param packSize - Number of cards per pack
 * @param numberOfPlayers - Number of players
 * @param poolSize - Total card pool size
 * @returns An array of cards ordered by rarity to suit pack creation
 */
function organizeCardsByRarity(
	cards: any[],
	rarityDistribution: RarityDistribution,
	packSize: number,
	numberOfPlayers: number,
	poolSize: number
): any[] {
	// Calculate the number of packs that will be created
	const numberOfPacks = Math.floor(poolSize / packSize);

	// Filter cards by their rarity
	const commons = cards.filter((card) => {
		const rarity = getRarityFromCard(card);
		return rarity?.toLowerCase() === 'common';
	});

	const rares = cards.filter((card) => {
		const rarity = getRarityFromCard(card);
		return rarity?.toLowerCase() === 'rare';
	});

	const superRares = cards.filter((card) => {
		const rarity = getRarityFromCard(card);
		return rarity?.toLowerCase() === 'super rare';
	});

	const ultraRares = cards.filter((card) => {
		const rarity = getRarityFromCard(card);
		return rarity?.toLowerCase() === 'ultra rare';
	});

	// Shuffle each rarity pile
	shuffleArray(commons);
	shuffleArray(rares);
	shuffleArray(superRares);
	shuffleArray(ultraRares);

	// Using rate-based approach or fixed counts?
	if (rarityDistribution.useRarityRates) {
		return organizeCardsByRarityRates(
			commons,
			rares,
			superRares,
			ultraRares,
			rarityDistribution,
			packSize,
			numberOfPacks,
			poolSize
		);
	} else {
		return organizeCardsByFixedCounts(
			commons,
			rares,
			superRares,
			ultraRares,
			rarityDistribution,
			packSize,
			numberOfPacks,
			poolSize
		);
	}
}

/**
 * Organizes cards using a stochastic rate-based approach for rarity distribution
 * @param commons - Array of common cards
 * @param rares - Array of rare cards
 * @param superRares - Array of super rare cards
 * @param ultraRares - Array of ultra rare cards
 * @param rarityDistribution - Rarity distribution settings
 * @param packSize - Number of cards per pack
 * @param numberOfPacks - Number of packs to create
 * @param poolSize - Total card pool size
 * @returns An array of cards organized into packs with stochastic rarity distribution
 */
function organizeCardsByRarityRates(
	commons: any[],
	rares: any[],
	superRares: any[],
	ultraRares: any[],
	rarityDistribution: RarityDistribution,
	packSize: number,
	numberOfPacks: number,
	_poolSize: number
): any[] {
	// Get the rates (ensure they sum to 100)
	const commonRate = rarityDistribution.commonRate || 0;
	const rareRate = rarityDistribution.rareRate || 0;
	const superRareRate = rarityDistribution.superRareRate || 0;

	// Calculate cumulative probabilities for random selection
	const rarityRanges = [
		commonRate, // 0 to commonRate
		commonRate + rareRate, // commonRate to commonRate+rareRate
		commonRate + rareRate + superRareRate, // ... and so on
		100 // Should be 100 (all four rates)
	];

	// Index trackers for each rarity pile
	let commonIndex = 0;
	let rareIndex = 0;
	let superRareIndex = 0;
	let ultraRareIndex = 0;

	const organizedDeck: any[] = [];

	// For each pack, assign cards based on probabilities
	for (let packIndex = 0; packIndex < numberOfPacks; packIndex++) {
		for (let cardIndex = 0; cardIndex < packSize; cardIndex++) {
			// Random number between 0 and 100
			const randomValue = Math.random() * 100;

			// Determine which rarity to pick based on the random value
			let selectedCard = null;

			if (randomValue < rarityRanges[0] && commonIndex < commons.length) {
				// Common card
				selectedCard = commons[commonIndex++];
			} else if (randomValue < rarityRanges[1] && rareIndex < rares.length) {
				// Rare card
				selectedCard = rares[rareIndex++];
			} else if (randomValue < rarityRanges[2] && superRareIndex < superRares.length) {
				// Super Rare card
				selectedCard = superRares[superRareIndex++];
			} else if (ultraRareIndex < ultraRares.length) {
				// Ultra Rare card
				selectedCard = ultraRares[ultraRareIndex++];
			}

			// If we've run out of cards of a specific rarity, use any available rarity
			if (!selectedCard) {
				if (commonIndex < commons.length) {
					selectedCard = commons[commonIndex++];
				} else if (rareIndex < rares.length) {
					selectedCard = rares[rareIndex++];
				} else if (superRareIndex < superRares.length) {
					selectedCard = superRares[superRareIndex++];
				} else if (ultraRareIndex < ultraRares.length) {
					selectedCard = ultraRares[ultraRareIndex++];
				} else {
					throw new Error('Ran out of cards while trying to fill the pack.');
				}
			}

			if (selectedCard) {
				organizedDeck.push(selectedCard);
			}
		}
	}

	// Log the actual distribution achieved
	const finalCommons = organizedDeck.filter((card) => {
		const rarity = getRarityFromCard(card);
		return rarity?.toLowerCase() === 'common';
	}).length;

	const finalRares = organizedDeck.filter((card) => {
		const rarity = getRarityFromCard(card);
		return rarity?.toLowerCase() === 'rare';
	}).length;

	const finalSuperRares = organizedDeck.filter((card) => {
		const rarity = getRarityFromCard(card);
		return rarity?.toLowerCase() === 'super rare';
	}).length;

	const finalUltraRares = organizedDeck.filter((card) => {
		const rarity = getRarityFromCard(card);
		return rarity?.toLowerCase() === 'ultra rare';
	}).length;

	console.log(
		`Final distribution: Commons: ${finalCommons} (${Math.round((finalCommons / organizedDeck.length) * 100)}%), ` +
			`Rares: ${finalRares} (${Math.round((finalRares / organizedDeck.length) * 100)}%), ` +
			`Super Rares: ${finalSuperRares} (${Math.round((finalSuperRares / organizedDeck.length) * 100)}%), ` +
			`Ultra Rares: ${finalUltraRares} (${Math.round((finalUltraRares / organizedDeck.length) * 100)}%)`
	);

	return organizedDeck;
}

/**
 * Organizes cards using a fixed count approach for rarity distribution
 * @param commons - Array of common cards
 * @param rares - Array of rare cards
 * @param superRares - Array of super rare cards
 * @param ultraRares - Array of ultra rare cards
 * @param rarityDistribution - Rarity distribution settings
 * @param packSize - Number of cards per pack
 * @param numberOfPacks - Number of packs to create
 * @param poolSize - Total card pool size
 * @returns An array of cards organized into packs with fixed rarity counts
 */
function organizeCardsByFixedCounts(
	commons: any[],
	rares: any[],
	superRares: any[],
	ultraRares: any[],
	rarityDistribution: RarityDistribution,
	packSize: number,
	numberOfPacks: number,
	poolSize: number
): any[] {
	// Calculate the number of cards of each rarity needed
	const commonCount = numberOfPacks * rarityDistribution.commonPerPack;
	const rareCount = numberOfPacks * rarityDistribution.rarePerPack;
	const superRareCount = numberOfPacks * rarityDistribution.superRarePerPack;
	const ultraRareCount = numberOfPacks * rarityDistribution.ultraRarePerPack;

	// Ensure we have enough cards of each rarity
	if (commons.length < commonCount) {
		console.warn(`Not enough commons (${commons.length}/${commonCount})`);
	}

	if (rares.length < rareCount) {
		console.warn(`Not enough rares (${rares.length}/${rareCount})`);
	}

	if (superRares.length < superRareCount) {
		console.warn(`Not enough super rares (${superRares.length}/${superRareCount})`);
	}

	if (ultraRares.length < ultraRareCount) {
		console.warn(`Not enough ultra rares (${ultraRares.length}/${ultraRareCount})`);
	}

	// Take the required number of cards from each rarity pile
	const selectedCommons = commons.slice(0, commonCount);
	const selectedRares = rares.slice(0, rareCount);
	const selectedSuperRares = superRares.slice(0, superRareCount);
	const selectedUltraRares = ultraRares.slice(0, ultraRareCount);

	// Organize cards for packs (interleave rarities)
	const organizedDeck: any[] = [];
	for (let packIndex = 0; packIndex < numberOfPacks; packIndex++) {
		// For each pack, add cards in the specified distribution
		for (let i = 0; i < rarityDistribution.commonPerPack; i++) {
			const cardIndex = packIndex * rarityDistribution.commonPerPack + i;
			if (cardIndex < selectedCommons.length) {
				organizedDeck.push(selectedCommons[cardIndex]);
			}
		}

		for (let i = 0; i < rarityDistribution.rarePerPack; i++) {
			const cardIndex = packIndex * rarityDistribution.rarePerPack + i;
			if (cardIndex < selectedRares.length) {
				organizedDeck.push(selectedRares[cardIndex]);
			}
		}

		for (let i = 0; i < rarityDistribution.superRarePerPack; i++) {
			const cardIndex = packIndex * rarityDistribution.superRarePerPack + i;
			if (cardIndex < selectedSuperRares.length) {
				organizedDeck.push(selectedSuperRares[cardIndex]);
			}
		}

		for (let i = 0; i < rarityDistribution.ultraRarePerPack; i++) {
			const cardIndex = packIndex * rarityDistribution.ultraRarePerPack + i;
			if (cardIndex < selectedUltraRares.length) {
				organizedDeck.push(selectedUltraRares[cardIndex]);
			}
		}
	}

	// Add remaining cards if we need to reach the pool size
	const cards = [...commons, ...rares, ...superRares, ...ultraRares];
	const remainingCards = cards.filter((card) => {
		return !organizedDeck.some((c) => c.card_id === card.card_id);
	});

	shuffleArray(remainingCards);
	while (organizedDeck.length < poolSize && remainingCards.length > 0) {
		organizedDeck.push(remainingCards.shift());
	}

	return organizedDeck;
}

/**
 * Gets the rarity of a card from its API data
 * @param card - The card object containing apiData and possibly custom_rarity
 * @returns The rarity string or null if not found
 */
function getRarityFromCard(card: any): string | null {
	// First check for custom rarity at card level
	if (card?.custom_rarity) {
		return card.custom_rarity;
	}
	// Fall back to Master Duel rarity from API data
	return card?.apiData?.rarity || null;
}

/**
 * Determines if a card belongs in the Extra Deck
 */
function isExtraDeckCard(apiData: any): boolean {
	if (!apiData || !apiData.type) {
		return false;
	}

	// Get the card type from the apiData
	const cardType = apiData.type.toLowerCase();

	// These types go in the Extra Deck
	return (
		cardType.includes('fusion') ||
		cardType.includes('synchro') ||
		cardType.includes('xyz') ||
		cardType.includes('link') ||
		cardType.includes('pendulum')
	);
}
