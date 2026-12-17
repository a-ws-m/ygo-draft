<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount, untrack } from 'svelte';
	import { createDraft } from '#lib/utils/draftCreator.ts';
	import { rochesterPlan } from '#lib/utils/rochester.ts';
	import type { ProcessedCube } from '#lib/utils/cubeProcessor.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import LoginPrompt from '#lib/components/LoginPrompt.svelte';
	import DraftMethodsModal from '#lib/components/DraftMethodsModal.svelte';
	import RarityDistribution from '#lib/components/RarityDistribution.svelte';
	import ArchetypeCollation from '#lib/components/ArchetypeCollation.svelte';
	import { archetypeCollationStatus } from '#lib/utils/archetypeCollation.ts';
	import type { ArchetypeCollationLevel } from '#lib/utils/archetypeCollation.ts';
	import CardList from '#lib/components/CardList.svelte';
	import RaritySelect from '#lib/components/RaritySelect.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Checkbox from '#lib/ui/Checkbox.svelte';
	import Select from '#lib/ui/Select.svelte';
	import FileInput from '#lib/ui/FileInput.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Divider from '#lib/ui/Divider.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';
	import { focusRing, stateChange } from '#lib/ui/shared.ts';

	// Optional so the form can be embedded where there is nothing to preview;
	// the landing page passes its handler and preview.
	// `sourceCubeId` carries the published cube the draft launches from, if any;
	// `initialCube` is that cube's cards, hydrated by the page that owns the URL.
	// `initialSettings` is a draft's stored settings, applied by `?fromDraft=<id>`;
	// it wins over whatever is still in `sessionStorage`.
	// `initialCubeName` is the loaded cube's name, used to default the draft label.
	let {
		onCubeUploaded = () => {},
		sourceCubeId,
		initialCube,
		initialCubeName,
		initialSettings
	}: {
		onCubeUploaded?: (cube: any[]) => void;
		sourceCubeId?: string;
		initialCube?: any[];
		initialCubeName?: string;
		initialSettings?: Record<string, unknown>;
	} = $props();

	const labelClass = 'font-body text-label-sm text-on-surface mb-gutter-xs block font-semibold';
	// Sits inline in a flex row, so it keeps no bottom margin.
	const labelInlineClass = 'font-body text-label-sm text-on-surface font-semibold';
	const mutedClass = 'font-body text-label-sm text-on-surface-variant';

	// Anchors styled as Buttons: both are navigations, so real links — crawlable
	// and they work without JS. Each also saves the current settings, so coming
	// back with a cube is lossless.
	const anchorButtonBase =
		'rounded-base border-ink font-body inline-flex h-10 shrink-0 items-center justify-center border-2 px-gutter-md text-label-lg font-semibold whitespace-nowrap select-none shadow-ink-sm';
	const primaryButtonClass = [
		anchorButtonBase,
		'bg-[var(--primary)] text-on-primary hover:bg-primary-container',
		stateChange,
		focusRing
	].join(' ');
	const browseButtonClass = [
		anchorButtonBase,
		'bg-surface-lowest text-on-surface hover:bg-surface-low',
		stateChange,
		focusRing
	].join(' ');

	// Use $state for reactive variables in Svelte 5
	let draftMethod = $state('rochester');
	let poolSize = $state(120);
	let draftedDeckSize = $state(60); // New variable for drafted deck size
	let numberOfPlayers = $state(2);
	let numberOfPiles = $state(3);
	let gridSize = $state(3); // New variable for grid draft
	let packSize = $derived(draftMethod === 'asynchronous' ? 20 : 15); // Changed default for async
	let picksPerPack = $state(5); // Changed default from 1 to 5
	let extraDeckAtEnd = $state(false); // Changed default to false
	let allowOverlap = $state(false); // New state for allowing overlap in player packs
	let showAllDecks = $state(false); // Show every participant's deck on the results screen (off by default)
	let advertise = $state(false); // Announce the draft in the project's Discord #lfg channel (off by default)
	let fairRochesterOrder = $state(false);
	let bundleSkipTurn = $state(false); // Rochester: bundles cost the next rotation
	let draftName = $state(''); // Optional label shown in the waiting room / results
	let useRarityDistribution = $state(false); // New state for rarity distribution option
	// Archetype focus applies to every draft method; rarity is its v1 alternative.
	let useArchetypeCollation = $state(false);
	let archetypeLevel = $state<ArchetypeCollationLevel>('standard');
	let commonPerPack = $derived(draftMethod == 'asynchronous' ? 10 : 7);
	let rarePerPack = $derived(draftMethod == 'asynchronous' ? 7 : 5);
	let superRarePerPack = $state(2);
	let ultraRarePerPack = $state(1);
	let cubeFile = $state<File | null>(null);
	let isCubeValid = $state(false);
	let isProcessing = $state(false);
	let errorMessage = $state('');
	let optionErrorMessage = $state('');
	let totalCards = $state(0);
	let cube = $state<any[]>([]);
	// Attached/free rows are never dealt; keep pool-only views for validation and
	// the rarity warnings.
	const poolCards = $derived(
		cube.filter((card) => !card?.is_free && card?.bundle_parent_index == null)
	);
	const cubeHasBundles = $derived(cube.some((card) => card?.bundle_parent_index != null));
	let isAuthenticated = $derived(!!authStore.session);
	// A public draft posts to the Discord #lfg channel, which the server gates on a
	// linked Discord account. A signed-out visitor has no session and a guest has
	// no link, so the option is offered but disabled for both.
	let canAdvertise = $derived(!!authStore.session && !authStore.session.user.isAnonymous);
	let showRarityWarning = $state(false);
	let hasCustomRarities = $state(false); // Track if the cube has custom rarities

	// The affected lists derive from the in-memory `cube`, so setting a card's
	// rarity in the warning modal immediately drops it here (and the warning
	// disappears once none are missing). `setCardRarity` mutates that same `cube`,
	// which is what `createDraft` reads.
	let cardsWithoutCustomRarity = $derived(
		hasCustomRarities ? poolCards.filter((card) => !card?.custom_rarity) : []
	);
	let cardsMissingBothRarities = $derived(
		poolCards.filter((card) => !card?.custom_rarity && !card?.apiData?.rarity)
	);
	// A custom rarity wins over the Master Duel one (`getRarityFromCard`), so a
	// card that only lacks an MD rarity but has custom is not "missing".
	let cardsWithoutRarity = $derived(
		hasCustomRarities
			? cardsWithoutCustomRarity
			: poolCards.filter((card) => !card?.custom_rarity && !card?.apiData?.rarity)
	);

	// Non-blocking: a saturated cube still drafts, just without a featured subset.
	const COLLATION_LEVEL_LABELS: Record<ArchetypeCollationLevel, string> = {
		light: 'Light',
		standard: 'Standard',
		heavy: 'Heavy'
	};
	let archetypeStatus = $derived(
		useArchetypeCollation && isCubeValid
			? archetypeCollationStatus(cube, poolSize, archetypeLevel)
			: null
	);

	// The modal renders a FROZEN snapshot taken when it opens, so fixing a card
	// never makes its row jump or vanish mid-edit. A queued row keeps the rarity it
	// had at snapshot time; the picker and the done-tick read the live `cube`.
	let raritySnapshot = $state<any[]>([]);
	// How many of the frozen rows now have a rarity (live), for the progress cue.
	let raritySnapshotDone = $derived(
		raritySnapshot.filter((card) => cube.find((c) => c.id === card.id)?.custom_rarity).length
	);

	// New state for custom rarity rates
	let useRarityRates = $state(false);
	let commonRate = $state(45);
	let rareRate = $state(30);
	let superRareRate = $state(15);
	let ultraRareRate = $state(10);

	let showDraftMethodsModal = $state(false);
	let showLoginModal = $state(false);

	// Constants for limits
	const MAX_POOL_SIZE = 15000;
	const MAX_PLAYERS = 10;
	// App-wide minimums, mirrored from `api/drafts/+server.ts` (owner decision).
	const MIN_POOL_SIZE = 24;
	const MIN_DRAFTED_DECK_SIZE = 8;
	const MAX_GRID_SIZE = 5; // Maximum grid size
	const MIN_GRID_SIZE = 2; // Minimum grid size

	// Derived value for max drafted deck size
	let maxDraftedDeckSize = $derived(Math.floor(MAX_POOL_SIZE / numberOfPlayers));

	// Derived value for cards needed per grid draft round
	let cardsPerGridRound = $derived(gridSize);
	let initialGridCards = $derived(gridSize * gridSize);

	// Derived value for total number of rounds in grid draft
	let totalGridRounds = $derived(Math.floor(draftedDeckSize / gridSize));

	// Derived value for total pool size needed for grid draft
	let gridTotalPoolSize = $derived(
		initialGridCards + totalGridRounds * cardsPerGridRound * numberOfPlayers
	);

	// Derived value for async draft pool size calculation
	let asyncTotalPoolSize = $derived.by(() => {
		// Calculate total packs needed per player
		const packsPerPlayer = Math.ceil(draftedDeckSize / picksPerPack);
		// Calculate total pool size
		return packsPerPlayer * packSize * numberOfPlayers;
	});

	// Derived value for player pool size in async drafts with overlap
	let playerPoolSize = $derived(Math.floor(poolSize / numberOfPlayers));

	// Rochester pack/pick sizing under the current rules (see #lib/utils/rochester.ts):
	// N full K-card packs for ceil(deckSize / K) rounds, picks spread across them.
	let rochester = $derived(rochesterPlan(numberOfPlayers, packSize, draftedDeckSize));
	// Cards opened but never picked: the cube supplies players × packSize × rounds,
	// each seat keeps draftedDeckSize.
	let rochesterDiscards = $derived(
		numberOfPlayers * (packSize * rochester.rounds - draftedDeckSize)
	);

	$effect(() => {
		// When we change the draft method away from asynchronous, we need to make sure number of players > 1
		if (draftMethod !== 'asynchronous' && numberOfPlayers < 2) {
			numberOfPlayers = 2;
		}
	});

	$effect(() => {
		// When we change the draft method we may need to reset some options
		if (!['rochester', 'asynchronous'].includes(draftMethod)) {
			useRarityDistribution = false; // Reset rarity distribution for these methods
		}
	});

	/** Loads processed cards into the form — the one path shared by a CSV upload
	 *  and a cube opened from the public library via `?cube=<id>`. */
	function applyCube(cards: ProcessedCube) {
		isCubeValid = true;
		errorMessage = '';
		cube = cards;
		totalCards = cards
			.filter((card) => !card?.is_free && card?.bundle_parent_index == null)
			.reduce((sum, card) => sum + card.quantity, 0);

		// Default the label to the loaded cube's name, but never overwrite an
		// existing one (a `?fromDraft` restore or something the user typed).
		if (!draftName.trim() && initialCubeName) draftName = initialCubeName;

		// `processCubeFile` attaches rarity metadata to the array; a library cube
		// carries `custom_rarity` per card instead. The affected lists are derived
		// from `cube` above.
		hasCustomRarities =
			!!cards.hasCustomRarities ||
			cards.some(
				(card) => !card?.is_free && card?.bundle_parent_index == null && card.custom_rarity
			);

		// Call the callback prop instead of dispatching an event
		onCubeUploaded(cube);
		validateOptions();
	}

	// A cube opened from the public library arrives after mount; load it once.
	// `untrack` keeps this effect keyed to the prop alone, so later option edits
	// never re-apply the cube (and never clobber the restored settings).
	let appliedInitialCube: any[] | null = null;
	$effect(() => {
		const cards = initialCube;
		if (!cards?.length || cards === appliedInitialCube) return;
		appliedInitialCube = cards;
		untrack(() => applyCube(cards));
	});

	function handleFileUpload(event: Event) {
		const target = event.target as HTMLInputElement;
		cubeFile = target.files?.[0] || null;
		if (cubeFile) {
			const file = cubeFile;
			isProcessing = true;
			errorMessage = '';
			import('#lib/utils/cubeProcessor.ts').then(({ processCubeFile }) => {
				processCubeFile(file)
					.then((uploadedCube) => {
						applyCube(uploadedCube);
					})
					.catch((error) => {
						console.error('Error processing cube file:', error);
						isCubeValid = false;
						errorMessage = error.message;
					})
					.finally(() => {
						isProcessing = false;
					});
			});
		} else {
			isCubeValid = false;
			errorMessage = 'No file uploaded. Please select a valid cube file.';
		}
	}

	/** Opens the warning with a fresh snapshot of the cards still missing a rarity. */
	function openRarityWarning() {
		raritySnapshot = cardsWithoutRarity.map((card) => ({ ...card }));
		showRarityWarning = true;
	}

	/** Live summary only: opens the warning when switching the option on leaves
	 *  cards unset, otherwise closes it. */
	function checkForCardsWithoutRarity() {
		if (
			useRarityDistribution &&
			['rochester', 'asynchronous'].includes(draftMethod) &&
			cardsWithoutRarity.length > 0
		) {
			openRarityWarning();
		} else {
			showRarityWarning = false;
		}
	}

	/** Sets a card's custom rarity in the in-memory cube the draft is created from. */
	function setCardRarity(cardId: number, rarity: string | null) {
		const card = cube.find((c) => c.id === cardId);
		if (card) card.custom_rarity = rarity;
	}

	// Modified validateOptions function to handle all draft methods and the new rarity rate option
	function validateOptions() {
		optionErrorMessage = '';

		// Nothing to validate until a cube is loaded: without one the option
		// defaults trip the minimums below, so the form would blame the options
		// when the real reason it can't start is that there is no cube yet.
		if (cube.length === 0) return;

		// App-wide minimums, enforced server-side too: block an undersized cube here
		// and say which field is short.
		if (
			['rochester', 'grid', 'asynchronous'].includes(draftMethod) &&
			draftedDeckSize < MIN_DRAFTED_DECK_SIZE
		) {
			optionErrorMessage = `Drafted deck size must be at least ${MIN_DRAFTED_DECK_SIZE}.`;
			return;
		}

		// First check database limits
		if (draftMethod === 'rochester' || draftMethod === 'grid' || draftMethod === 'asynchronous') {
			// For Rochester, calculate pool size from the shared pack/pick plan
			if (draftMethod === 'rochester') {
				poolSize = rochester.poolRequired;
			} else if (draftMethod === 'grid') {
				// For Grid, calculate pool size based on rounds needed
				poolSize = gridTotalPoolSize;
			} else if (draftMethod === 'asynchronous') {
				// For Asynchronous, calculate from deck size and picks per pack
				poolSize = asyncTotalPoolSize;
			}
		}

		if (poolSize < MIN_POOL_SIZE) {
			optionErrorMessage = `Pool size must be at least ${MIN_POOL_SIZE} cards.`;
			return;
		}

		if (poolSize > MAX_POOL_SIZE) {
			optionErrorMessage = `Pool size cannot exceed ${MAX_POOL_SIZE} cards.`;
			return;
		}

		if (numberOfPlayers > MAX_PLAYERS) {
			optionErrorMessage = `Number of players cannot exceed ${MAX_PLAYERS}.`;
			return;
		}

		// Check if both extraDeckAtEnd and useRarityDistribution are enabled
		if (extraDeckAtEnd && useRarityDistribution) {
			optionErrorMessage =
				'You cannot use both "Move extra deck cards to end" and "Rarity distribution" options together.';
			return;
		}

		// The controls disable each other, so this only fires for restored settings.
		if (useRarityDistribution && useArchetypeCollation) {
			optionErrorMessage = 'Use either rarity distribution or archetype focus, not both.';
			return;
		}

		// Then check other validations
		if (!allowOverlap && poolSize > totalCards) {
			optionErrorMessage = 'Pool size cannot exceed the total number of cards in the cube.';
		} else if (draftMethod === 'asynchronous' && allowOverlap && playerPoolSize > totalCards) {
			optionErrorMessage = `With overlap enabled, each player's pool (${playerPoolSize} cards) cannot exceed the total number of cards in the cube (${totalCards} cards).`;
		}

		if (['rochester', 'asynchronous'].includes(draftMethod)) {
			if (packSize < numberOfPlayers) {
				optionErrorMessage = 'Pack size must be at least equal to the number of players.';
			} else if (draftMethod === 'rochester' && totalCards < rochester.poolRequired) {
				optionErrorMessage = `Rochester needs ${rochester.poolRequired} cards (${numberOfPlayers} × ${packSize} × ${rochester.rounds} rounds); this cube has ${totalCards}.`;
				return;
			}

			// Validation for rarity distribution
			if (useRarityDistribution) {
				if (useRarityRates) {
					// Check if rates sum to 100%
					const rateTotal = commonRate + rareRate + superRareRate + ultraRareRate;
					if (rateTotal !== 100) {
						optionErrorMessage = `Rarity rates total (${rateTotal}%) must equal 100%.`;
						return;
					}
				} else {
					const rarityTotal = commonPerPack + rarePerPack + superRarePerPack + ultraRarePerPack;
					if (rarityTotal !== packSize) {
						optionErrorMessage = `Rarity distribution total (${rarityTotal}) must equal pack size (${packSize}).`;
						return;
					}
				}
			}
		} else if (draftMethod === 'winston') {
			if (poolSize < numberOfPiles) {
				optionErrorMessage = 'Pool size must be at least equal to the number of piles.';
			}
		} else if (draftMethod === 'grid') {
			// Grid draft specific validations
			if (gridSize < MIN_GRID_SIZE || gridSize > MAX_GRID_SIZE) {
				optionErrorMessage = `Grid size must be between ${MIN_GRID_SIZE} and ${MAX_GRID_SIZE}.`;
				return;
			}

			// Check if drafted deck size is divisible by grid size (each player gets grid-size cards per turn)
			if (draftedDeckSize % gridSize !== 0) {
				optionErrorMessage = `Drafted deck size (${draftedDeckSize}) must be divisible by grid size (${gridSize}).`;
				return;
			}

			// Calculate total cards needed for all grid rounds
			const totalCardsNeeded = gridTotalPoolSize;

			// Check if total pool has enough cards for all rounds
			if (poolSize < totalCardsNeeded) {
				optionErrorMessage = `Pool needs at least ${totalCardsNeeded} cards for all players to draft ${draftedDeckSize} cards each using ${gridSize}×${gridSize} grids.`;
				return;
			}

			// Check if the cube has enough cards
			if (totalCards < totalCardsNeeded) {
				optionErrorMessage = `Not enough cards in the cube. Need at least ${totalCardsNeeded} cards for all players to draft ${draftedDeckSize} cards each.`;
				return;
			}
		}

		if (draftMethod === 'asynchronous') {
			// Asynchronous draft specific validations
			if (picksPerPack > packSize) {
				optionErrorMessage = `Picks per pack (${picksPerPack}) cannot exceed pack size (${packSize}).`;
				return;
			}

			if (picksPerPack <= 0) {
				optionErrorMessage = 'Picks per pack must be at least 1.';
				return;
			}

			if (packSize <= 0) {
				optionErrorMessage = 'Pack size must be at least 1.';
				return;
			}

			// Calculate total packs needed
			const packsPerPlayer = Math.ceil(draftedDeckSize / picksPerPack);
			const totalCardsNeeded = packsPerPlayer * packSize * numberOfPlayers;

			// Check if the cube has enough cards when overlap is not allowed
			if (!allowOverlap && totalCardsNeeded > totalCards) {
				optionErrorMessage = `Not enough cards in the cube. Need at least ${totalCardsNeeded} cards for all players to draft.`;
				return;
			}

			// When overlap is allowed, we only need to check per-player pool size
			if (allowOverlap && playerPoolSize > totalCards) {
				optionErrorMessage = `Not enough cards in the cube. With overlap enabled, each player needs ${playerPoolSize} cards.`;
				return;
			}
		}
	}

	async function startDraft() {
		if (!isCubeValid || optionErrorMessage) return;

		isProcessing = true;

		try {
			// Calculate pool size based on draft method
			if (draftMethod === 'rochester') {
				poolSize = rochester.poolRequired;
			} else if (draftMethod === 'grid') {
				poolSize = gridTotalPoolSize;
			} else if (draftMethod === 'asynchronous') {
				// Calculate how many packs each player needs to reach the drafted deck size
				const packsPerPlayer = Math.ceil(draftedDeckSize / picksPerPack);
				// Calculate pool size needed per player (not total)
				// For async drafts, each player gets their own independent pool of the same size
				poolSize = packsPerPlayer * packSize * numberOfPlayers;
			}

			// Ensure all necessary data is included in the draft creation
			const draftId = await createDraft(
				draftMethod,
				poolSize,
				numberOfPlayers,
				cube.map((card) => ({
					id: card.id,
					name: card.name,
					quantity: card.quantity,
					type: card.type,
					apiData: card.apiData,
					imageUrl: card.imageUrl,
					smallImageUrl: card.smallImageUrl,
					custom_rarity: card?.custom_rarity,
					index: card?.index,
					bundle_parent_index: card?.bundle_parent_index ?? null,
					is_free: card?.is_free === true
				})),
				// Third parameter is different based on draft method
				draftMethod === 'winston'
					? numberOfPiles
					: draftMethod === 'grid'
						? gridSize
						: draftMethod === 'asynchronous'
							? picksPerPack
							: 3,
				// Fourth parameter is pack size for Rochester and Async
				draftMethod === 'rochester' || draftMethod === 'asynchronous' ? packSize : 5,
				extraDeckAtEnd,
				// Rarity distribution for Rochester and Async drafts
				(draftMethod === 'rochester' || draftMethod === 'asynchronous') && useRarityDistribution
					? {
							commonPerPack,
							rarePerPack,
							superRarePerPack,
							ultraRarePerPack,
							useRarityRates,
							commonRate,
							rareRate,
							superRareRate,
							ultraRareRate
						}
					: null,
				// Drafted deck size parameter
				draftMethod === 'grid' || draftMethod === 'rochester' || draftMethod === 'asynchronous'
					? draftedDeckSize
					: undefined,
				draftMethod === 'asynchronous' ? picksPerPack : undefined,
				// Add the new allowOverlap parameter
				draftMethod === 'asynchronous' ? allowOverlap : undefined,
				// Public cube this draft launches from, when the form was opened with one
				sourceCubeId,
				// Show every participant's deck on the results screen
				showAllDecks,
				// Optional draft label
				draftName.trim() || undefined,
				// Announce the draft in the project's Discord #lfg channel
				advertise,
				// Balance early and late Rochester pack visits across seats
				draftMethod === 'rochester' && fairRochesterOrder,
				// Archetype focus applies to every draft method
				useArchetypeCollation ? archetypeLevel : null,
				// Rochester: a bundle costs the next rotation
				draftMethod === 'rochester' && bundleSkipTurn
			);

			// Store draft settings in sessionStorage for additional backup
			saveDraftSettings();

			// Navigate to the appropriate page based on draft method
			if (draftMethod === 'asynchronous') {
				goto(resolve(`async-draft?id=${draftId}`));
			} else {
				goto(resolve(`draft?id=${draftId}`));
			}
		} catch (error) {
			console.error('Error starting draft:', error);
			errorMessage = 'Failed to start draft. Please try again.';
		} finally {
			isProcessing = false;
		}
	}

	// Auth is required only for the action, not the page: an anonymous visitor
	// can still browse the form and method info; clicking the action opens the
	// sign-in prompt instead of the page being a login wall.
	function handleStartDraft() {
		if (!isAuthenticated) {
			showLoginModal = true;
			return;
		}
		startDraft();
	}

	function handleLoggedIn() {
		showLoginModal = false;
		startDraft();
	}

	/**
	 * Draft options persisted in `sessionStorage`. The restore exists so a round
	 * trip away from the form — e.g. out to `/cubes` to pick a cube — comes back
	 * lossless instead of resetting to defaults.
	 */
	type DraftSettings = {
		draftMethod: string;
		poolSize: number;
		draftedDeckSize?: number;
		numberOfPlayers: number;
		numberOfPiles?: number;
		gridSize?: number;
		packSize?: number;
		picksPerPack?: number;
		extraDeckAtEnd: boolean;
		useRarityDistribution: boolean;
		useArchetypeCollation: boolean;
		archetypeLevel?: ArchetypeCollationLevel;
		allowOverlap?: boolean;
		showAllDecks: boolean;
		fairRochesterOrder?: boolean;
		bundleSkipTurn?: boolean;
		name?: string;
		raritySettings?: {
			commonPerPack: number;
			rarePerPack: number;
			superRarePerPack: number;
			ultraRarePerPack: number;
			useRarityRates: boolean;
			commonRate: number;
			rareRate: number;
			superRareRate: number;
			ultraRareRate: number;
		};
	};

	const DRAFT_METHODS = ['rochester', 'winston', 'grid', 'asynchronous'];
	const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
	const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
	const isCollationLevel = (v: unknown): v is ArchetypeCollationLevel =>
		v === 'light' || v === 'standard' || v === 'heavy';

	function saveDraftSettings() {
		const settings: DraftSettings = {
			draftMethod,
			poolSize,
			draftedDeckSize: ['rochester', 'grid', 'asynchronous'].includes(draftMethod)
				? draftedDeckSize
				: undefined,
			numberOfPlayers,
			numberOfPiles: draftMethod === 'winston' ? numberOfPiles : undefined,
			gridSize: draftMethod === 'grid' ? gridSize : undefined,
			packSize: ['rochester', 'asynchronous'].includes(draftMethod) ? packSize : undefined,
			picksPerPack: draftMethod === 'asynchronous' ? picksPerPack : undefined,
			extraDeckAtEnd,
			useRarityDistribution,
			useArchetypeCollation,
			archetypeLevel,
			allowOverlap: draftMethod === 'asynchronous' ? allowOverlap : undefined,
			showAllDecks,
			fairRochesterOrder: draftMethod === 'rochester' ? fairRochesterOrder : undefined,
			bundleSkipTurn: draftMethod === 'rochester' ? bundleSkipTurn : undefined,
			name: draftName || undefined,
			raritySettings: useRarityDistribution
				? {
						commonPerPack,
						rarePerPack,
						superRarePerPack,
						ultraRarePerPack,
						useRarityRates,
						commonRate,
						rareRate,
						superRareRate,
						ultraRareRate
					}
				: undefined
		};
		sessionStorage.setItem('draftSettings', JSON.stringify(settings));
	}

	/** Applies saved settings, ignoring anything malformed — this storage is user-writable. */
	function restoreDraftSettings() {
		const raw = sessionStorage.getItem('draftSettings');
		if (!raw) return;
		let saved: unknown;
		try {
			saved = JSON.parse(raw);
		} catch {
			return;
		}
		if (!saved || typeof saved !== 'object') return;
		applyDraftSettings(saved as Record<string, unknown>);
	}

	/** Sets the form's fields from a settings object, field by field and defensively. */
	function applyDraftSettings(s: Record<string, unknown>) {
		// Method first: it re-derives pack size / common / rare, which are then
		// overridden below by the saved values.
		if (typeof s.draftMethod === 'string' && DRAFT_METHODS.includes(s.draftMethod))
			draftMethod = s.draftMethod;
		if (isNum(s.poolSize)) poolSize = s.poolSize;
		if (isNum(s.draftedDeckSize)) draftedDeckSize = s.draftedDeckSize;
		if (isNum(s.numberOfPlayers)) numberOfPlayers = s.numberOfPlayers;
		if (isNum(s.numberOfPiles)) numberOfPiles = s.numberOfPiles;
		if (isNum(s.gridSize)) gridSize = s.gridSize;
		if (isNum(s.packSize)) packSize = s.packSize;
		if (isNum(s.picksPerPack)) picksPerPack = s.picksPerPack;
		if (isBool(s.extraDeckAtEnd)) extraDeckAtEnd = s.extraDeckAtEnd;
		if (isBool(s.useRarityDistribution)) useRarityDistribution = s.useRarityDistribution;
		if (isBool(s.useArchetypeCollation)) useArchetypeCollation = s.useArchetypeCollation;
		if (isCollationLevel(s.archetypeLevel)) archetypeLevel = s.archetypeLevel;
		if (isBool(s.allowOverlap)) allowOverlap = s.allowOverlap;
		if (isBool(s.showAllDecks)) showAllDecks = s.showAllDecks;
		if (isBool(s.fairRochesterOrder)) fairRochesterOrder = s.fairRochesterOrder;
		if (isBool(s.bundleSkipTurn)) bundleSkipTurn = s.bundleSkipTurn;
		if (typeof s.name === 'string') draftName = s.name;

		const rarity = s.raritySettings;
		if (rarity && typeof rarity === 'object') {
			const r = rarity as Record<string, unknown>;
			if (isNum(r.commonPerPack)) commonPerPack = r.commonPerPack;
			if (isNum(r.rarePerPack)) rarePerPack = r.rarePerPack;
			if (isNum(r.superRarePerPack)) superRarePerPack = r.superRarePerPack;
			if (isNum(r.ultraRarePerPack)) ultraRarePerPack = r.ultraRarePerPack;
			if (isBool(r.useRarityRates)) useRarityRates = r.useRarityRates;
			if (isNum(r.commonRate)) commonRate = r.commonRate;
			if (isNum(r.rareRate)) rareRate = r.rareRate;
			if (isNum(r.superRareRate)) superRareRate = r.superRareRate;
			if (isNum(r.ultraRareRate)) ultraRareRate = r.ultraRareRate;
		}

		// Restored options can conflict (e.g. rarity + archetype focus); surface it.
		validateOptions();
	}

	onMount(restoreDraftSettings);

	// A `?fromDraft=<id>` open hands the draft's settings in after mount. Run it
	// as an effect rather than at mount so it also covers the async arrival; the
	// explicit request wins over whatever `sessionStorage` still held.
	let appliedInitialSettings: Record<string, unknown> | null = null;
	$effect(() => {
		const s = initialSettings;
		if (!s || s === appliedInitialSettings) return;
		appliedInitialSettings = s;
		untrack(() => applyDraftSettings(s));
	});
</script>

{#snippet rarityActions({ card }: { card: any })}
	{@const live = cube.find((c) => c.id === card.id)}
	<div class="mt-gutter-xs gap-gutter-xs flex items-center justify-center">
		<RaritySelect
			value={live?.custom_rarity}
			name={card.name}
			onchange={(rarity) => setCardRarity(card.id, rarity)}
		/>
		<span class="flex w-5 shrink-0 justify-center" aria-hidden="true">
			{#if live?.custom_rarity}
				<span class="text-tertiary" data-testid="rarity-edit-done">
					<Icon name="check" size="1.25rem" />
				</span>
			{/if}
		</span>
	</div>
{/snippet}

{#snippet helpTrigger(label: string, onclick: (() => void) | undefined = undefined)}
	<button
		type="button"
		aria-label={label}
		onclick={(e) => {
			// Guard: if this trigger is ever nested inside a <label>, a click would
			// forward to the labelled control. Stop it; the focusin the click produces
			// still opens the tooltip. (All callers sit outside a label today.)
			e.preventDefault();
			e.stopPropagation();
			onclick?.();
		}}
		class={[
			'rounded-base font-body border-ink bg-surface-lowest text-on-surface hover:bg-surface-container text-label-lg inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center border font-semibold',
			focusRing,
			stateChange
		]}
	>
		?
	</button>
{/snippet}

<!-- Shared between the two Public-draft rows (hover-wrapped when disabled,
     "?"-only when enabled), so the panel copy lives in one place. -->
{#snippet publicDraftInfo()}
	<div class="gap-gutter-sm flex flex-col">
		<h4 class="font-body text-title-md text-on-surface">Public draft</h4>
		<p class={mutedClass}>
			Posts the draft in the community Discord #lfg channel so anyone there can join. You need a
			linked Discord account to use this.
		</p>
		{#if !canAdvertise}
			<p class={mutedClass}>Sign in with Discord to turn this on.</p>
		{/if}
		<p class={mutedClass}>
			<a
				class="hover:text-primary-container text-[var(--primary)] underline underline-offset-2"
				href="https://discord.gg/atbNpQ4PVP"
				target="_blank"
				rel="noopener noreferrer"
			>
				Join the Discord
			</a>
		</p>
	</div>
{/snippet}

<div class="space-y-6">
	<!-- Cube source: build one in the builder, start from a public cube or your
	     own published cubes, or upload your own CSV — upload last. -->
	<div class="relative">
		<div class="gap-gutter-md flex flex-col">
			<div class="gap-gutter-sm flex flex-wrap">
				<a
					href={resolve('/builder')}
					class={[primaryButtonClass, 'flex-1']}
					data-testid="build-cube"
					onclick={saveDraftSettings}
				>
					Build a cube
				</a>
				<a
					href={resolve('/cubes')}
					class={[browseButtonClass, 'flex-1']}
					data-testid="browse-cubes"
					onclick={saveDraftSettings}
				>
					Browse public cubes
				</a>
				<a
					href={resolve('/cubes?mine=1')}
					class={[browseButtonClass, 'flex-1']}
					data-testid="my-cubes"
					onclick={saveDraftSettings}
				>
					My cubes
				</a>
			</div>

			<Divider label="OR" />

			<div>
				<div class="mb-gutter-xs flex items-center">
					<label for="cube-file" class={labelInlineClass}> Upload Cube File (.csv) </label>
					<div class="ml-gutter-sm relative">
						<Tooltip interactive>
							{@render helpTrigger('Cube file information')}
							<div class="tooltip-content hidden">
								<div class="gap-gutter-sm flex flex-col">
									<h4 class="font-body text-title-md text-on-surface">Cube File Format</h4>
									<p class={mutedClass}>
										Find one in the <a
											href={resolve('/cubes')}
											class="text-[var(--primary)] underline"
										>
											public library
										</a>
										or build one in the
										<a href={resolve('/builder')} class="text-[var(--primary)] underline">
											cube builder
										</a>. You can download any cube as a CSV file from its cube page.
									</p>
									<p class={mutedClass}>
										<strong>Custom Rarities:</strong> To add custom rarities, include a fifth column in
										your CSV with one of the following values: "Common", "Rare", "Super Rare", "Ultra
										Rare". To do this, add a comma to each row, followed by the custom rarity. You can
										also just use the acronyms ("c", "r", "sr", "ur"). Master Duel rarities are used if
										not specified.
									</p>
								</div>
							</div>
						</Tooltip>
					</div>
				</div>
				<FileInput
					id="cube-file"
					accept=".csv"
					onchange={handleFileUpload}
					disabled={isProcessing}
				/>
			</div>
		</div>

		{#if isProcessing}
			<!-- Spinner with loading message - properly positioned over upload section -->
			<div
				class="bg-surface-container/80 rounded-base absolute inset-0 z-10 flex items-center justify-center"
			>
				<Loading
					size="lg"
					label="Fetching card data (this may take a while)"
					class="text-[var(--primary)]"
				/>
			</div>
		{/if}

		{#if errorMessage}
			<p class="font-body text-label-sm mt-gutter-sm text-[var(--error)]" role="alert">
				{errorMessage}
			</p>
		{/if}
	</div>

	<!-- Optional label shown in the waiting room and on the results screen. -->
	<div>
		<label for="draft-name" class={labelClass}>
			Draft name <span class="text-on-surface-variant font-normal">(optional)</span>
		</label>
		<Input
			id="draft-name"
			data-testid="draft-name"
			bind:value={draftName}
			maxlength={60}
			placeholder="e.g. Friday night Rochester"
			autocomplete="off"
		/>
	</div>

	<!-- Draft Method Selection -->
	<div>
		<div class="mb-gutter-xs flex items-center">
			<label for="draft-method" class={labelInlineClass}> Draft Method </label>
			<div class="ml-gutter-sm relative">
				{@render helpTrigger('Draft method rules', () => (showDraftMethodsModal = true))}
			</div>
		</div>
		<Select id="draft-method" bind:value={draftMethod} onchange={validateOptions}>
			<option value="rochester">Rochester Draft</option>
			<option value="winston">Winston Draft</option>
			<option value="grid">Grid Draft</option>
			<option value="asynchronous">Asynchronous Draft</option>
		</Select>
	</div>

	<!-- Pool Size -->
	{#if draftMethod === 'rochester' || draftMethod === 'grid' || draftMethod === 'asynchronous'}
		<div>
			<label for="drafted-deck-size" class={labelClass}>
				Drafted deck size <span class="text-on-surface-variant font-normal">
					(max: {maxDraftedDeckSize})
				</span>
			</label>
			<Input
				id="drafted-deck-size"
				type="number"
				bind:value={draftedDeckSize}
				min={MIN_DRAFTED_DECK_SIZE}
				max={maxDraftedDeckSize}
				oninput={validateOptions}
			/>
			{#if draftMethod === 'rochester'}
				<p class={['mt-gutter-xs', mutedClass]}>
					Opening packs: {numberOfPlayers} × {packSize} cards · {rochester.rounds} rounds · picks per
					seat {draftedDeckSize} ({rochester.picksPerRound.join('/')}) · cube needed {rochester.poolRequired}
					· {rochesterDiscards}
					discarded
				</p>
			{:else if draftMethod === 'grid'}
				<p class={['mt-gutter-xs', mutedClass]}>
					Total pool size: {gridTotalPoolSize} cards ({initialGridCards} initial grid cards + {cardsPerGridRound}
					cards × {totalGridRounds}
					rounds × {numberOfPlayers} players)
				</p>
			{:else}
				<p class={['mt-gutter-xs', mutedClass]}>
					Pool size per player: {asyncTotalPoolSize / numberOfPlayers} cards (Total: {asyncTotalPoolSize}
					cards for all players)
				</p>
			{/if}
		</div>
	{:else}
		<div>
			<label for="pool-size" class={labelClass}>
				Pool Size <span class="text-on-surface-variant font-normal">(max: {MAX_POOL_SIZE})</span>
			</label>
			<Input
				id="pool-size"
				type="number"
				bind:value={poolSize}
				min={MIN_POOL_SIZE}
				max={MAX_POOL_SIZE}
				oninput={validateOptions}
			/>
		</div>
	{/if}

	<!-- Number of Players -->
	<div>
		<label for="number-of-players" class={labelClass}>
			Number of Players <span class="text-on-surface-variant font-normal">
				(max: {MAX_PLAYERS})
			</span>
		</label>
		<Input
			id="number-of-players"
			type="number"
			bind:value={numberOfPlayers}
			min={draftMethod === 'asynchronous' ? 1 : 2}
			max={MAX_PLAYERS}
			oninput={validateOptions}
		/>
	</div>

	<!-- Rochester Draft Options -->
	{#if draftMethod === 'rochester'}
		<div>
			<label for="pack-size" class={labelClass}> Pack Size </label>
			<Input id="pack-size" type="number" bind:value={packSize} min="1" oninput={validateOptions} />
		</div>
		<div class="flex items-center">
			<Checkbox
				id="fair-rochester-order"
				bind:checked={fairRochesterOrder}
				label="Fair Rochester order"
			/>
			<div class="ml-gutter-sm relative">
				<Tooltip interactive>
					{@render helpTrigger('Why use fair Rochester order?')}
					<div class="tooltip-content hidden">
						<div class="gap-gutter-sm flex flex-col">
							<h4 class="font-body text-title-md text-on-surface">Fair Rochester order</h4>
							<p class={mutedClass}>
								Everyone still picks at the same time. In each complete block of {numberOfPlayers} picks,
								you visit every pack once. Your opening pack shifts each round.
							</p>
							<p class={mutedClass}>
								For player counts and pack lengths in our schedule table, we use a precomputed order
								that balances early and late access to each pack. For other combinations, the order
								reverses after each block. Picks are spread evenly across the rounds, and each round
								discards its unused cards.
							</p>
							<p class={mutedClass}>
								Our starting question came from Cooper and Dutle’s study of two-player turn order,
								<a
									href="https://arxiv.org/abs/1110.1137"
									target="_blank"
									rel="noreferrer"
									class="text-primary underline"
								>
									<em>Greedy Galois Games</em>
								</a>. For related work on balancing the effect of position in an ordered block, see
								Yeh, Bradley and Notz,
								<a
									href="https://doi.org/10.1080/01621459.1985.10478214"
									target="_blank"
									rel="noreferrer"
									class="text-primary underline"
								>
									<em>Nearly Trend-Free Block Designs</em>
								</a>.
							</p>
						</div>
					</div>
				</Tooltip>
			</div>
		</div>

		{#if cubeHasBundles}
			<Checkbox
				id="bundle-skip-turn"
				data-testid="bundle-skip-turn"
				bind:checked={bundleSkipTurn}
				label="Taking a bundle costs your next pick"
			/>
			{#if bundleSkipTurn && fairRochesterOrder}
				<p class={mutedClass}>
					The sit-out penalty overrides the fair-order balance for the affected player.
				</p>
			{/if}
		{/if}

		<!-- Rarity Distribution Component -->
		<RarityDistribution
			bind:useRarityDistribution
			bind:commonPerPack
			bind:rarePerPack
			bind:superRarePerPack
			bind:ultraRarePerPack
			bind:useRarityRates
			bind:commonRate
			bind:rareRate
			bind:superRareRate
			bind:ultraRareRate
			{packSize}
			{extraDeckAtEnd}
			{useArchetypeCollation}
			{validateOptions}
			{checkForCardsWithoutRarity}
		/>
	{:else if draftMethod === 'winston'}
		<div>
			<label for="number-of-piles" class={labelClass}> Number of Piles </label>
			<Input
				id="number-of-piles"
				type="number"
				bind:value={numberOfPiles}
				min="1"
				oninput={validateOptions}
			/>
		</div>
	{:else if draftMethod === 'grid'}
		<div>
			<label for="grid-size" class={labelClass}>
				Grid Size <span class="text-on-surface-variant font-normal">
					({MIN_GRID_SIZE}-{MAX_GRID_SIZE})
				</span>
			</label>
			<Input
				id="grid-size"
				type="number"
				bind:value={gridSize}
				min={MIN_GRID_SIZE}
				max={MAX_GRID_SIZE}
				oninput={validateOptions}
			/>
			<p class={['mt-gutter-xs', mutedClass]}>
				{gridSize}×{gridSize} grid ({cardsPerGridRound} cards per grid)
			</p>
			<p class={['mt-gutter-xs', mutedClass]}>
				Each player will get {gridSize} cards per turn, for {totalGridRounds} turns
			</p>
		</div>
	{:else if draftMethod === 'asynchronous'}
		<div>
			<label for="pack-size" class={labelClass}> Pack Size </label>
			<Input id="pack-size" type="number" bind:value={packSize} min="1" oninput={validateOptions} />
		</div>

		<div>
			<label for="picks-per-pack" class={labelClass}> Picks per Pack </label>
			<Input
				id="picks-per-pack"
				type="number"
				bind:value={picksPerPack}
				min="1"
				max={packSize}
				oninput={validateOptions}
			/>
			<p class={['mt-gutter-xs', mutedClass]}>
				Each player will select {picksPerPack} cards from every pack of {packSize} cards.
			</p>
		</div>

		<!-- New option for allowing overlap in packs with tooltip. The help trigger
		     is a SIBLING of the checkbox (same shape as the other form tooltips),
		     not a Checkbox child — a child lands the tooltip holder inside the
		     <label> and breaks the row. -->
		<div class="gap-gutter-xs flex flex-col">
			<div class="flex items-center">
				<Checkbox
					id="allow-overlap"
					bind:checked={allowOverlap}
					onchange={validateOptions}
					label="Allow overlap in player packs"
				/>
				<div class="ml-gutter-sm relative">
					<Tooltip>
						{@render helpTrigger('Overlap option information')}
						<div class="tooltip-content hidden">
							<div class="gap-gutter-sm flex flex-col">
								<h4 class="font-body text-title-md text-on-surface">Overlap Option</h4>
								<p class={mutedClass}>
									When enabled, each player gets their own independent card pool. This means players
									might see some of the same cards as other players.
								</p>
								<p class={mutedClass}>
									When disabled, players will only see cards from their portion of the overall pool,
									ensuring no cards are duplicated between players.
								</p>
								<p class={mutedClass}>
									Enable this option when your cube is smaller than the total required pool size or
									when you want players to have equal access to powerful cards.
								</p>
							</div>
						</div>
					</Tooltip>
				</div>
			</div>
			{#if allowOverlap}
				<p class={['ml-gutter-xl', mutedClass]}>
					Each player pool: {playerPoolSize} cards (total: {poolSize} cards for all players)
				</p>
			{/if}
		</div>

		<!-- Rarity Distribution Component -->
		<RarityDistribution
			bind:useRarityDistribution
			bind:commonPerPack
			bind:rarePerPack
			bind:superRarePerPack
			bind:ultraRarePerPack
			bind:useRarityRates
			bind:commonRate
			bind:rareRate
			bind:superRareRate
			bind:ultraRareRate
			{packSize}
			{extraDeckAtEnd}
			{useArchetypeCollation}
			{validateOptions}
			{checkForCardsWithoutRarity}
		/>
	{/if}

	<!-- Archetype focus applies to every draft method. It composes with
	     "extra deck at end" (selection first, extra deck last) but not with
	     rarity distribution in v1. -->
	<ArchetypeCollation
		bind:useArchetypeCollation
		bind:archetypeLevel
		disabled={useRarityDistribution}
	/>

	<!-- Extra Deck at End Option -->
	<Checkbox
		id="extra-deck-at-end"
		bind:checked={extraDeckAtEnd}
		onchange={() => {
			if (extraDeckAtEnd) {
				useRarityDistribution = false;
			}
			validateOptions();
		}}
		disabled={useRarityDistribution}
		label="Move extra deck cards to end of the pool"
	/>

	<!-- Results-screen option: off by default, so the results screen shows only the
	     viewer's own deck. -->
	<Checkbox
		id="show-all-decks"
		data-testid="show-all-decks"
		bind:checked={showAllDecks}
		label="Show all players' decks when the draft ends"
	/>

	<!-- Public-draft option: off by default. Needs a linked Discord account (the
	     server checks), so a guest sees it disabled. When disabled the Tooltip wraps
	     the whole row, since a disabled input fires no hover events of its own; when
	     enabled it is the same "?"-only structure as the other options. -->
	{#if canAdvertise}
		<div class="flex items-center">
			<Checkbox
				id="public-draft"
				data-testid="public-draft"
				bind:checked={advertise}
				label="Public draft"
			/>
			<div class="ml-gutter-sm relative">
				<Tooltip interactive>
					{@render helpTrigger('Public draft information')}
					<div class="tooltip-content hidden">
						{@render publicDraftInfo()}
					</div>
				</Tooltip>
			</div>
		</div>
	{:else}
		<div class="flex items-center">
			<Tooltip interactive>
				<Checkbox
					id="public-draft"
					data-testid="public-draft"
					bind:checked={advertise}
					disabled
					label="Public draft"
				/>
				<div class="ml-gutter-sm relative">
					{@render helpTrigger('Public draft information')}
				</div>
				<div class="tooltip-content hidden">
					{@render publicDraftInfo()}
				</div>
			</Tooltip>
		</div>
	{/if}

	<!-- Option Validation Error -->
	{#if optionErrorMessage}
		<Alert variant="error">
			{optionErrorMessage}
		</Alert>
	{/if}

	<!-- Custom Rarities Message -->
	{#if isCubeValid && hasCustomRarities && useRarityDistribution}
		{#if cardsWithoutCustomRarity.length > 0}
			<Alert variant="warning" title="Cards without custom rarity">
				<p>
					{cardsWithoutCustomRarity.length} cards don't have custom rarity information.
					{#if cardsMissingBothRarities.length === 0}
						Master Duel rarities will be used for all these cards.
					{:else}
						Master Duel rarities will be used for {cardsWithoutCustomRarity.length -
							cardsMissingBothRarities.length} cards.
						<span class="font-semibold text-[var(--error)]">
							However, {cardsMissingBothRarities.length}
							{cardsMissingBothRarities.length === 1 ? 'card' : 'cards'}
							{cardsMissingBothRarities.length === 1 ? 'is' : 'are'} missing both custom and Master Duel
							rarities and won't be included in the draft.
						</span>
					{/if}
					<Button
						variant="link"
						size="sm"
						class="ml-gutter-xs"
						onclick={openRarityWarning}
						data-testid="rarity-edit"
					>
						Set missing rarities.
					</Button>
				</p>
			</Alert>
		{:else}
			<Alert variant="success" title="Custom rarities detected" icon="info">
				<p>Custom rarities will be used for card distribution in Rochester draft.</p>
			</Alert>
		{/if}
	{/if}

	<!-- Archetype focus on a small cube: not blocking, it just features
	     everything, so it sits with the warnings and leaves Start enabled. -->
	{#if archetypeStatus && (archetypeStatus.saturated || archetypeStatus.allFeatured)}
		<Alert
			variant="warning"
			title={archetypeStatus.eligibleArchetypes === 0
				? 'Archetype focus has nothing to feature'
				: 'Archetype focus has little to choose from'}
		>
			{#if archetypeStatus.eligibleArchetypes === 0}
				<p>
					This cube has no archetypes with at least two different cards, so Archetype focus will not
					change the pool. Turn it off.
				</p>
			{:else}
				<p>
					This cube has few enough archetype cards that {COLLATION_LEVEL_LABELS[archetypeLevel]} will
					feature every archetype rather than a subset. Choose Light for more variety, or turn Archetype
					focus off.
				</p>
				<p>
					{archetypeStatus.eligibleCopies} archetype
					{archetypeStatus.eligibleCopies === 1 ? 'card' : 'cards'} across
					{archetypeStatus.eligibleArchetypes}
					{archetypeStatus.eligibleArchetypes === 1 ? 'archetype' : 'archetypes'}.
				</p>
			{/if}
		</Alert>
	{/if}

	<!-- Submit Button. Auth is required only for the action. -->
	<div>
		<Button
			variant="primary"
			icon="play-circle"
			class="w-full"
			onclick={handleStartDraft}
			disabled={isAuthenticated && (!isCubeValid || isProcessing || !!optionErrorMessage)}
		>
			Start Draft
		</Button>
	</div>
</div>

<!-- Sign-in prompt: opened by the create-draft action when there is no session. -->
<Modal bind:open={showLoginModal} labelledby="login-prompt-heading">
	<LoginPrompt onLogin={handleLoggedIn} />
</Modal>

<!-- Draft Methods Modal -->
<DraftMethodsModal bind:isOpen={showDraftMethodsModal} />

<!-- Warning Modal for Cards Without Rarity — the list is frozen at open, so
     each row stays put as it is fixed; the summary above stays live. -->
{#if showRarityWarning && raritySnapshot.length > 0}
	<Modal bind:open={showRarityWarning} title="Warning: Cards Without Rarity Information" size="lg">
		{#if hasCustomRarities}
			<p class="font-body text-body-md text-on-surface-variant">
				The following cards don't have custom rarity information. Master Duel rarities will be used
				for these cards.
				{#if cardsMissingBothRarities.length > 0}
					<span class="font-semibold text-[var(--error)]">
						However, some cards (highlighted in red) are missing both custom and Master Duel
						rarities and won't be included in the draft.
					</span>
				{/if}
			</p>
		{:else}
			<p class="font-body text-body-md text-on-surface-variant">
				The following cards don't have Master Duel rarity information and won't be included in the
				draft if you use rarity distribution:
			</p>
		{/if}
		<p class="font-body text-label-sm text-on-surface-variant mt-gutter-sm">
			<span class="text-tertiary font-semibold" data-testid="rarity-edit-progress">
				{raritySnapshotDone} of {raritySnapshot.length} set
			</span>
			· Rarities set here apply to this draft only.
		</p>
		<div class="my-gutter-md">
			<CardList cube={raritySnapshot} cardActions={rarityActions} />
		</div>

		{#snippet footer()}
			<Button
				variant="primary"
				onclick={() => {
					showRarityWarning = false;
				}}
			>
				I Understand
			</Button>
			<Button
				variant="ghost"
				onclick={() => {
					useRarityDistribution = false;
					showRarityWarning = false;
					validateOptions();
				}}
			>
				Disable Rarity Distribution
			</Button>
		{/snippet}
	</Modal>
{/if}
