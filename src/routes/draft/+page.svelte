<script lang="ts">
	import { onDestroy } from 'svelte';
	import * as api from '#lib/api/index.ts';
	import {
		applyState,
		applyRoster,
		applyPresence,
		applyNames,
		applyEvent,
		hydrateCards,
		setActionSender
	} from '#lib/utils/draftManager.svelte.ts';
	import CardList from '#lib/components/CardList.svelte';
	import DeckPileBoard, { type DeckPile } from '#lib/components/DeckPileBoard.svelte';
	import RochesterDraftView from '#lib/components/RochesterDraftView.svelte';
	import WinstonDraftView from '#lib/components/WinstonDraftView.svelte';
	import GridDraftView from '#lib/components/GridDraftView.svelte';
	import DraftPresenceStrip from '#lib/components/DraftPresenceStrip.svelte';
	import RulesModal from '#lib/components/RulesModal.svelte';
	import LoginPrompt from '#lib/components/LoginPrompt.svelte';
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import { draftStatus } from '#lib/stores/draftStatus.svelte.ts';
	import type { DraftStatusTone } from '#lib/stores/draftStatusCore.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import Icon from '#lib/components/Icon.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Card from '#lib/ui/Card.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Join from '#lib/ui/Join.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import SeatBadge from '#lib/ui/SeatBadge.svelte';
	import { chimeEnabled, playChime } from '#lib/utils/chime.ts';

	let draftId = $state('');
	let isLoading = $state(true);
	let loadError = $state<string | null>(null);
	let isCreator = $state(false);
	let creatorId = $state('');
	// The draft's "show every participant's deck" option (off by default).
	let showAllDecks = $state(false);
	// Creator-supplied label; falls back to "Draft" when blank.
	let draftName = $state<string | null>(null);
	const displayName = $derived(draftName?.trim() || 'Draft');
	let showRulesModal = $state(false);
	let linkCopied = $state(false);
	let shareableUrl = $state('');
	let showStartAnyway = $state(false);

	let socket: WebSocket | null = null;
	let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	let reconnectDelay = 1000;
	let closedByUs = false;
	let socketDown = $state(false);

	// The viewer's seat. -1 before the draft starts (or for a spectator), which is
	// also how every view already decides whether this user may act.
	const myIndex = $derived(draftStore.store.participants.indexOf(draftStore.store.userId));

	// Results screen: one deck at a time, chosen from a sticky sidebar. The
	// selection resets to the viewer's own deck whenever a different draft mounts.
	let activeResultIndex = $state<number | null>(null);
	const visibleResultDecks = $derived(
		draftStore.store.participants
			.map((playerId, index) => ({ playerId, index }))
			.filter(({ playerId }) => showAllDecks || playerId === draftStore.store.userId)
	);
	const activeResultDeck = $derived(
		visibleResultDecks.find((deck) => deck.index === activeResultIndex) ??
			visibleResultDecks.find((deck) => deck.index === myIndex) ??
			visibleResultDecks[0] ??
			null
	);

	// The sidebar has two groups: players, then the deck's piles for your own deck.
	const PILE_OPTIONS: { id: DeckPile; label: string }[] = [
		{ id: 'main', label: 'Main' },
		{ id: 'extra', label: 'Extra' },
		{ id: 'side', label: 'Side' },
		{ id: 'excluded', label: 'Excluded' }
	];
	let activePile = $state<DeckPile>('main');
	let pileCounts = $state<Record<DeckPile, number>>({
		main: 0,
		extra: 0,
		side: 0,
		excluded: 0
	});
	// Every visible deck is curatable locally, so the sidebar always has a Deck group.
	const showResultSidebar = $derived(visibleResultDecks.length > 0);
	const isDraftFinished = $derived(
		draftStore.store.allFinished ||
			(draftStore.store.draftMethod === 'rochester' && draftStore.store.playerFinished)
	);
	const draftStatusText = $derived(
		visibleResultDecks.length > 1
			? 'Draft finished — pick a deck from the sidebar.'
			: 'Draft finished.'
	);
	const STATUS_TONE: Record<DraftStatusTone, string> = {
		neutral: 'text-on-surface-variant',
		info: 'text-on-surface-variant',
		success: 'text-[var(--tertiary)]',
		warning: 'text-[var(--warning)]'
	};
	// Priority: connection > finished > whatever the mounted draft view reports.
	const headerStatus = $derived.by(() => {
		if (socketDown) return { text: 'Reconnecting…', tone: 'warning' as const };
		if (isDraftFinished) return { text: draftStatusText, tone: 'success' as const };
		return draftStatus.current;
	});

	// A signed-in non-participant watching an active draft read-only.
	const isSpectator = $derived(
		draftStore.store.draftStarted && draftStore.store.participants.length > 0 && myIndex === -1
	);

	// Whether this viewer must act right now: winston/grid hand the turn to one
	// seat, rochester is simultaneous (every seat that has not picked this rotation).
	const isMyTurn = $derived(
		draftStore.store.draftStarted &&
			!draftStore.store.allFinished &&
			myIndex >= 0 &&
			(draftStore.store.draftMethod === 'rochester'
				? !draftStore.store.selectedPlayers.includes(myIndex)
				: draftStore.store.currentPlayer === myIndex)
	);

	// Page-context nudge for a hidden tab. Web Push is skipped for a connected
	// socket (see `DraftRoom.runTurnPush`), so this is the only alert while the user
	// is elsewhere in the browser; a visible tab already shows the turn inline.
	// Rising edge only, so a state frame that keeps the turn on me stays quiet.
	let wasMyTurn = false;
	$effect(() => {
		const mine = isMyTurn;
		const rising = mine && !wasMyTurn;
		wasMyTurn = mine;
		if (!rising || !document.hidden) return;
		if (chimeEnabled(draftStore.store.userId)) playChime();
	});

	// Canonical, public projection of the store for e2e convergence checks: drop
	// the viewer's id and every per-viewer private field (decks, piles, packs,
	// decline availability), plus display-only presence metadata, so two clients
	// compare byte-for-byte.
	const wireState = $derived(
		JSON.stringify(draftStore.store, (k, v) =>
			k === 'userId' ||
			k === 'draftedDeck' ||
			k === 'draftedDecks' ||
			k === 'piles' ||
			k === 'rounds' ||
			k === 'deck' ||
			k === 'canDecline' ||
			k === 'playerFinished' ||
			k === 'hasSelected' ||
			// Presence/roster are display-only and depend on when a tab connected:
			// a page opened after start never receives the waiting-room roster.
			k === 'rosterUsers' ||
			k === 'presenceUsers' ||
			k === 'watchersCount' ||
			k === 'draftReady' ||
			k === 'participantNames' ||
			k === 'participantUsers'
				? undefined
				: v
		)
	);
	// The per-viewer current Rochester pack, for the e2e action driver. The public
	// wire-state intentionally omits every pack, including the viewer's own.
	const ownPack = $derived(
		myIndex >= 0
			? JSON.stringify((draftStore.getCurrentPack(myIndex) ?? []).map((card) => card.index))
			: '[]'
	);

	function toggleRulesModal() {
		showRulesModal = !showRulesModal;
	}

	function copyShareableLink() {
		navigator.clipboard
			.writeText(shareableUrl)
			.then(() => {
				linkCopied = true;
				setTimeout(() => {
					linkCopied = false;
				}, 3000);
			})
			.catch((err) => {
				console.error('Could not copy text: ', err);
			});
	}

	function handleBeforeUnload(event: BeforeUnloadEvent) {
		if (draftStore.store.draftStarted && !draftStore.store.allFinished) {
			event.preventDefault();
			event.returnValue = 'Your draft will pause — you can safely rejoin from the same link.';
			return event.returnValue;
		}
	}

	async function loadDraftData() {
		isLoading = true;
		loadError = null;

		try {
			const { draft, cubes } = await api.getDraft(draftId);

			const userId = authStore.session?.user?.id;
			isCreator = !!userId && draft.created_by === userId;
			creatorId = draft.created_by ?? '';
			showAllDecks = draft.show_all_decks;
			draftName = draft.name;

			draftStore.initializeDraft({
				id: draftId,
				draftMethod: draft.draft_method,
				poolSize: draft.pool_size,
				numberOfPlayers: draft.number_of_players,
				numberOfPiles: draft.number_of_piles || 3,
				packSize: draft.pack_size || 15,
				draftStarted: draft.status === 'active',
				draftedDeckSize:
					draft.drafted_deck_size ||
					Math.floor((draft.pool_size ?? 0) / (draft.number_of_players ?? 1))
			});

			// The DO broadcasts card ids only; load the pool's cards so `applyState`
			// can rebuild the full objects the views render. `api.getCards` chunks
			// the ids under the `/api/cards` per-request cap internally.
			const ids = [
				...new Set(cubes.map((c) => c.card_id).filter((id): id is number => id != null))
			];
			hydrateCards(await api.getCards(ids));
		} catch (error) {
			console.error('Error loading draft:', error);
			loadError = error instanceof Error ? error.message : String(error);
		} finally {
			isLoading = false;
		}
	}

	// Open the DO socket: fetch a short-lived ticket, then connect. The DO is
	// authoritative — every `state` message fully replaces the projected store.
	async function connectSocket() {
		// Cancel any pending retry and drop the previous socket so reconnect
		// attempts never stack. Nulling `socket` first makes the old socket's
		// `close` handler a no-op (it only reacts when it is still current).
		if (reconnectTimer) {
			clearTimeout(reconnectTimer);
			reconnectTimer = null;
		}
		const previous = socket;
		socket = null;
		previous?.close();

		try {
			const res = await fetch(`/api/drafts/${draftId}/connect`, {
				headers: { accept: 'application/json' }
			});
			if (!res.ok) {
				const body = (await res.json().catch(() => ({}))) as { error?: string };
				throw new Error(body.error || 'Unable to join the draft room');
			}
			const { ticket } = (await res.json()) as { ticket: string };

			const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
			const ws = new WebSocket(
				`${wsProto}//${location.host}/api/drafts/${draftId}/socket?ticket=${encodeURIComponent(ticket)}`
			);
			socket = ws;
			setActionSender((action) => {
				if (ws.readyState === WebSocket.OPEN)
					ws.send(JSON.stringify({ type: 'action', ...action }));
			});

			// e2e-only hook: deterministic socket control for the concurrency/race and
			// forced-drop tests (a UI click cannot reliably race two contexts). Gated on
			// VITE_E2E so it is dead-code-eliminated from a normal production build.
			if (import.meta.env.VITE_E2E) {
				(window as unknown as { __draftTest?: unknown }).__draftTest = {
					send: (action: object) => {
						if (ws.readyState === WebSocket.OPEN)
							ws.send(JSON.stringify({ type: 'action', ...action }));
					},
					drop: () => ws.close(),
					connected: () => ws.readyState === WebSocket.OPEN
				};
			}

			ws.addEventListener('open', () => {
				reconnectDelay = 1000;
				socketDown = false;
			});

			ws.addEventListener('message', (ev) => {
				let msg;
				try {
					msg = JSON.parse(ev.data);
				} catch {
					return;
				}
				if (msg.type === 'state') applyState(msg.state);
				else if (msg.type === 'roster') applyRoster(msg.users);
				else if (msg.type === 'presence') applyPresence(msg.users);
				else if (msg.type === 'names') applyNames(msg.users);
				else if (msg.type === 'event') applyEvent(msg.event, msg.payload);
				else if (msg.type === 'error') console.error('Draft error:', msg.message);
			});

			ws.addEventListener('close', () => {
				if (ws !== socket) return; // superseded or closed by us — ignore
				socket = null;
				setActionSender(null);
				if (!closedByUs) {
					socketDown = true;
					scheduleReconnect();
				}
			});
		} catch (error) {
			console.error('Error connecting to draft socket:', error);
			loadError = error instanceof Error ? error.message : String(error);
			if (!closedByUs) {
				socketDown = true;
				scheduleReconnect();
			}
		}
	}

	function scheduleReconnect() {
		if (reconnectTimer) clearTimeout(reconnectTimer);
		reconnectTimer = setTimeout(() => {
			connectSocket();
		}, reconnectDelay);
		reconnectDelay = Math.min(reconnectDelay * 2, 15000);
	}

	async function setupDraft() {
		const newDraftId = new URLSearchParams(window.location.search).get('id') || '';

		if (!newDraftId) {
			loadError = 'No draft ID provided. Please check the URL.';
			isLoading = false;
			return;
		}

		if (draftId !== newDraftId) {
			draftStore.resetDraftStore();
			draftId = newDraftId;
		}

		shareableUrl = `${window.location.origin}${window.location.pathname}?id=${draftId}`;

		draftStore.store.userId = authStore.session?.user?.id || '';
		console.log('User ID:', draftStore.store.userId);

		if (!draftStore.store.userId) {
			loadError = 'You must be logged in to participate in a draft.';
			isLoading = false;
			return;
		}

		await loadDraftData();
		await connectSocket();
	}

	// Children render before auth resolves now (the layout no longer gates on
	// auth), so wire the draft up once the session is known.
	let initialized = false;
	$effect(() => {
		if (authStore.loading || initialized) return;
		initialized = true;
		if (authStore.session) setupDraft();
		else isLoading = false;
	});

	function closeSocket() {
		closedByUs = true;
		if (reconnectTimer) clearTimeout(reconnectTimer);
		reconnectTimer = null;
		setActionSender(null);
		const ws = socket;
		socket = null;
		ws?.close();
	}

	// `unload` only fires when the page is really leaving (beforeunload can be
	// cancelled), so it's the safe place to hang up the socket.
	function handleUnload() {
		closeSocket();
	}

	onDestroy(closeSocket);

	async function startDraft() {
		// Membership is D1 participants ∪ the live roster, resolved server-side, so
		// starting with fewer players than advertised is supported (the creator
		// confirms first).
		showStartAnyway = false;
		try {
			await api.startDraft(draftId);
			draftStore.store.draftStarted = true;
		} catch (error) {
			console.error('Error starting draft:', error);
			loadError = `Failed to start draft: ${error instanceof Error ? error.message : String(error)}`;
		}
	}

	function handleLogin() {
		isLoading = true;
		setupDraft();
	}
</script>

<svelte:head>
	<title>YGO Draft Room {draftId}</title>
	<meta name="description" content="Create your custom Yu-Gi-Oh! draft experience." />
	<meta name="robots" content="noindex" />
</svelte:head>

<svelte:window onbeforeunload={handleBeforeUnload} onunload={handleUnload} />

<RulesModal bind:isOpen={showRulesModal} draftMethod={draftStore.store.draftMethod || 'winston'} />

<Modal
	bind:open={showStartAnyway}
	title="Start with {draftStore.store.rosterUsers.length}/{draftStore.store
		.numberOfPlayers} players?"
>
	<p>
		Only the {draftStore.store.rosterUsers.length} players in the room will draft. Anyone who joins later
		will watch.
	</p>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (showStartAnyway = false)}>Cancel</Button>
		<Button variant="warning" onclick={startDraft} data-testid="start-anyway-confirm">
			Start Draft
		</Button>
	{/snippet}
</Modal>

{#if authStore.session && !isLoading && import.meta.env.VITE_E2E}
	<span hidden data-testid="wire-state">{wireState}</span>
	<span hidden data-testid="own-pack">{ownPack}</span>
{/if}

{#if socketDown && !draftStore.store.draftStarted}
	<Alert
		variant="warning"
		icon="loader"
		class="m-gutter-md"
		data-testid="reconnecting"
		role="status"
	>
		Reconnecting…
	</Alert>
{/if}

<div class="bg-surface min-h-screen">
	{#if isLoading}
		<!-- Static shell first: the heading is the mobile LCP element, so it should
		     paint with FCP instead of waiting for auth → draft fetch → socket. -->
		<div
			class="px-page-margin py-section mx-auto flex w-full max-w-3xl flex-col items-center text-center"
		>
			<h1 class="font-display text-headline-lg text-on-surface mb-gutter-sm">Draft Room</h1>
			<p class="font-body text-body-lg text-on-surface-variant mb-section">Loading draft…</p>
			<Loading size="lg" label="Loading draft data…" />
		</div>
	{:else if loadError && loadError !== 'You must be logged in to participate in a draft.'}
		<div class="p-gutter-md">
			<Alert variant="error" icon="x-circle" class="mx-auto max-w-2xl">
				<div class="gap-gutter-md flex flex-wrap items-center">
					<span><strong class="font-semibold">Error:</strong> {loadError}</span>
					<Button variant="danger" size="sm" onclick={loadDraftData}>Retry</Button>
				</div>
			</Alert>
		</div>
	{:else if !authStore.session}
		<Card class="m-gutter-lg mx-auto max-w-lg">
			<div class="gap-gutter-md flex flex-col">
				<h1 class="font-display text-headline-md text-on-surface">Draft Room: {draftId}</h1>
				<p class="font-body text-body-lg text-on-surface-variant">
					Please login to join this draft
				</p>
				<LoginPrompt onLogin={handleLogin} />
			</div>
		</Card>
	{:else if !draftStore.store.draftStarted}
		<div class="px-page-margin py-section mx-auto flex max-w-3xl flex-col items-center text-center">
			<h1 class="font-display text-headline-lg text-on-surface mb-gutter-sm">Draft Waiting Room</h1>
			<p
				class="font-display text-title-lg text-on-surface mb-gutter-sm"
				data-testid="draft-name-display"
			>
				{displayName}
			</p>
			<span hidden data-testid="draft-ready">
				{draftStore.store.draftReady ? 'ready' : 'waiting'}
			</span>
			<p class="font-body text-body-lg text-on-surface-variant mb-section">
				Waiting for draft to start…
			</p>

			<Alert
				variant="info"
				title="Share this link to invite other players"
				class="mb-section w-full max-w-xl text-left"
			>
				<Join class="mt-gutter-xs w-full">
					<Input
						readonly
						value={shareableUrl}
						class="font-brand-mono text-mono-sm min-w-0 flex-1"
					/>
					<Button variant="primary" icon="clipboard" onclick={copyShareableLink}>
						{linkCopied ? 'Copied!' : 'Copy'}
					</Button>
				</Join>
			</Alert>

			<div class="gap-gutter-md flex w-full max-w-xl flex-col items-center">
				<Card class="w-full">
					<div class="gap-gutter-md flex flex-col">
						<div class="flex items-center justify-between">
							<span
								class="gap-gutter-sm font-display text-title-lg text-on-surface flex items-center"
							>
								<Icon name="users" size="20" />
								Players
							</span>
							<Badge variant="secondary" data-testid="presence-count">
								{draftStore.store.rosterUsers.length}/{draftStore.store.numberOfPlayers}
							</Badge>
						</div>

						<ul class="gap-gutter-sm flex flex-col">
							{#each Array(draftStore.store.numberOfPlayers) as _, seat (seat)}
								{@const user = draftStore.store.rosterUsers[seat]}
								<li
									class={[
										'rounded-base gap-gutter-sm px-gutter-sm py-gutter-xs flex items-center border',
										user
											? 'border-outline-variant bg-surface-low'
											: 'border-outline bg-surface-low border-dashed'
									]}
								>
									<SeatBadge
										n={seat + 1}
										variant={user?.id === authStore.session?.user?.id
											? 'you'
											: user?.id === creatorId
												? 'secondary'
												: 'primary'}
										label="Seat {seat + 1}"
									/>
									<span class="gap-gutter-sm text-body-md flex flex-1 items-center text-left">
										<span
											class={[
												'h-2.5 w-2.5 shrink-0 rounded-full',
												user ? 'bg-secondary' : 'bg-surface-highest'
											]}
										></span>
										{#if user}
											<span class="font-body text-on-surface">{user.name}</span>
										{:else}
											<span class="font-body text-on-surface-variant">Waiting for a player…</span>
										{/if}
									</span>
									{#if user?.id === authStore.session?.user?.id}
										<Badge variant="primary" size="sm">You</Badge>
									{/if}
									{#if user?.id === creatorId}
										<Badge variant="neutral" size="sm">Host</Badge>
									{/if}
								</li>
							{/each}
						</ul>
					</div>
				</Card>

				{#if draftStore.store.draftReady && isCreator}
					<Button
						variant="primary"
						size="lg"
						icon="play-circle"
						onclick={startDraft}
						data-testid="start-draft"
						class="w-64"
					>
						Start Draft
					</Button>
				{:else if draftStore.store.draftReady}
					<Alert variant="success" class="w-full text-left">
						All players have joined! Waiting for host to start the draft…
					</Alert>
				{:else if isCreator && draftStore.store.rosterUsers.length >= 2}
					<Button
						variant="warning"
						onclick={() => (showStartAnyway = true)}
						data-testid="start-anyway"
						class="w-full"
					>
						Start now with {draftStore.store.rosterUsers.length}/{draftStore.store.numberOfPlayers} players
					</Button>
				{:else}
					<Alert variant="warning" class="w-full text-left">
						Waiting for more players to join…
					</Alert>
				{/if}
			</div>
		</div>
	{:else}
		<header
			class="border-ink bg-surface gap-gutter-sm px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between border-b-2"
		>
			<div class="gap-gutter-md flex min-w-0 flex-wrap items-center">
				<p class="font-body text-body-md text-on-surface min-w-0">
					{displayName}
					<span class="text-on-surface-variant">· Draft ID: {draftId}</span>
				</p>
				{#if draftStore.store.participants.length > 0}
					<DraftPresenceStrip />
				{/if}
				<span
					class="font-body text-label-sm {headerStatus
						? STATUS_TONE[headerStatus.tone]
						: 'text-on-surface-variant'}"
					role="status"
					aria-live="polite"
					aria-atomic="true"
					data-testid="draft-status"
				>
					{#if headerStatus}
						{#if socketDown}
							<span class="font-semibold" data-testid="reconnecting">{headerStatus.text}</span>
						{:else}
							{headerStatus.text}
						{/if}
					{/if}
				</span>
			</div>
			<div class="gap-gutter-sm flex flex-wrap items-center">
				{#if isSpectator}
					<Badge variant="warning" size="lg" data-testid="spectating">
						<Icon name="users" size="14" />
						Spectating
					</Badge>
				{/if}
				<Button
					variant="ghost"
					size="sm"
					icon="help-circle"
					iconPosition="trailing"
					onclick={toggleRulesModal}
				>
					Rules
				</Button>
				<Badge variant="neutral" size="lg" data-testid="presence-count">
					{draftStore.store.participants.length}/{draftStore.store.numberOfPlayers} players
				</Badge>
			</div>
		</header>

		{#if draftStore.store.draftStarted && !draftStore.store.allFinished && isSpectator}
			<div
				class="border-outline-variant bg-surface-low rounded-base mx-gutter-md mt-gutter-md gap-gutter-sm px-gutter-md py-gutter-sm flex items-center border"
				data-testid="turn-banner"
			>
				<Icon name="users" size="18" />
				<span class="font-body text-body-md font-medium">
					You're watching this draft. Controls are disabled.
				</span>
			</div>
		{/if}
	{/if}

	{#if authStore.session && !isLoading && !loadError}
		{#if !draftStore.store.draftStarted}
			<!-- The "Waiting for Draft to Start" card has been removed -->
		{:else if isDraftFinished}
			<div
				class="gap-gutter-lg p-gutter-lg flex w-full flex-col items-center"
				data-testid="results"
			>
				<div class="gap-gutter-lg flex w-full flex-col md:flex-row md:items-start">
					{#if showResultSidebar}
						<Card
							class="md:top-gutter-lg w-full shrink-0 self-start md:sticky md:w-60"
							data-testid="result-sidebar"
						>
							{#if visibleResultDecks.length > 1}
								<h3 class="font-display text-title-md text-on-surface">Players</h3>
								<div class="gap-gutter-xs mt-gutter-sm flex flex-col">
									{#each visibleResultDecks as deck (deck.playerId)}
										{@const selected = activeResultDeck?.index === deck.index}
										<Button
											variant={selected ? 'primary' : 'secondary'}
											class="w-full"
											aria-pressed={selected}
											onclick={() => (activeResultIndex = deck.index)}
											data-testid={`result-player-${deck.index}`}
										>
											<span class="gap-gutter-sm flex w-full items-center justify-between">
												<span class="truncate text-left">
													{draftStore.playerName(deck.playerId)}
													{#if deck.playerId === draftStore.store.userId}
														<span class="font-normal opacity-75">(you)</span>
													{/if}
												</span>
												<span class="text-label-sm shrink-0 font-normal tabular-nums">
													{draftStore.store.draftedDecks[deck.index]?.length ?? 0}
												</span>
											</span>
										</Button>
									{/each}
								</div>
							{/if}

							{#if activeResultDeck}
								<h3
									class="font-display text-title-md text-on-surface {visibleResultDecks.length > 1
										? 'mt-gutter-md'
										: ''}"
								>
									Deck
								</h3>
								<div class="gap-gutter-xs mt-gutter-sm flex flex-col">
									{#each PILE_OPTIONS as option (option.id)}
										<Button
											variant={activePile === option.id ? 'primary' : 'secondary'}
											class="w-full"
											aria-pressed={activePile === option.id}
											onclick={() => (activePile = option.id)}
											data-testid={`result-pile-${option.id}`}
										>
											<span class="gap-gutter-sm flex w-full items-center justify-between">
												<span class="truncate text-left">{option.label}</span>
												<span class="text-label-sm shrink-0 font-normal tabular-nums">
													{pileCounts[option.id]}
												</span>
											</span>
										</Button>
									{/each}
								</div>
							{/if}
						</Card>
					{/if}

					{#if activeResultDeck}
						{@const index = activeResultDeck.index}
						{@const playerId = activeResultDeck.playerId}
						<!-- No outer card/header: the sidebar already names the deck and counts
						     its cards, and the pile/export panels bring their own surfaces. -->
						<div
							class="gap-gutter-md flex min-w-0 flex-1 flex-col"
							data-testid="result-deck-{index}"
						>
							<!-- Piles are browser-local, so curating someone else's deck cannot
							     conflict with their own choices; the key keeps one map per deck.
							     Remount per player: the pile map is loaded on mount only, and card
							     keys (cube indexes) collide across decks. -->
							{#key playerId}
								<DeckPileBoard
									bind:activePile
									deck={draftStore.store.draftedDecks[index] ?? []}
									storageKey={`draft-piles:${draftStore.store.draftId}:${playerId}`}
									onCounts={(counts) => (pileCounts = counts)}
								/>
							{/key}
						</div>
					{/if}
				</div>
			</div>
		{:else if draftStore.store.draftMethod === 'winston'}
			<WinstonDraftView />
		{:else if draftStore.store.draftMethod === 'rochester'}
			<div class="p-gutter-lg">
				<RochesterDraftView />
			</div>
		{:else if draftStore.store.draftMethod === 'grid'}
			<div class="p-gutter-lg">
				<GridDraftView />
			</div>
		{:else}
			<div class="gap-gutter-md p-gutter-lg flex w-full flex-col md:flex-row">
				<Card class="flex-1">
					<div class="gap-gutter-sm flex flex-col">
						<h2 class="font-display text-title-lg text-on-surface">Unsupported Draft Type</h2>
						<p class="font-body text-body-md text-on-surface-variant">
							The draft type "{draftStore.store.draftMethod}" is not currently supported.
						</p>
					</div>
				</Card>

				<CardList cube={draftStore.store.draftedDeck} />
			</div>
		{/if}
	{/if}
</div>
