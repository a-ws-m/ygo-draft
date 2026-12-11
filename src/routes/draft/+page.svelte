<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import * as api from '#lib/api/index.ts';
	import {
		applyState,
		applyPresence,
		applyEvent,
		hydrateCards,
		setActionSender
	} from '#lib/utils/draftManager.svelte.ts';
	import CardList from '#lib/components/CardList.svelte';
	import RochesterDraftView from '#lib/components/RochesterDraftView.svelte';
	import WinstonDraftView from '#lib/components/WinstonDraftView.svelte';
	import GridDraftView from '#lib/components/GridDraftView.svelte';
	import RulesModal from '#lib/components/RulesModal.svelte';
	import LoginPrompt from '#lib/components/LoginPrompt.svelte';
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import { store as authStore } from '#lib/stores/authStore.svelte.ts';
	import feather from 'feather-icons';

	let draftId = $state('');
	let isLoading = $state(true);
	let loadError = $state<string | null>(null);
	let isCreator = $state(false);
	let showRulesModal = $state(false);
	let linkCopied = $state(false);
	let shareableUrl = $state('');

	let socket: WebSocket | null = null;
	let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	let reconnectDelay = 1000;
	let closedByUs = false;
	let socketDown = $state(false);

	// Canonical, context-independent projection of the store for e2e convergence
	// checks: drop the viewer's id and their own (per-player) drafted deck + the
	// flags derived from them, so two clients compare byte-for-byte.
	const wireState = $derived(
		JSON.stringify(draftStore.store, (k, v) =>
			k === 'userId' || k === 'draftedDeck' || k === 'playerFinished' || k === 'hasSelected'
				? undefined
				: v
		)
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
			event.returnValue =
				'You are in the middle of a draft. You cannot return, and the draft will break for other players. Are you sure you want to leave?';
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

			draftStore.initializeDraft({
				id: draftId,
				draftMethod: draft.draft_method,
				poolSize: draft.pool_size,
				numberOfPlayers: draft.number_of_players,
				connectedUsers: draft.connected_users,
				numberOfPiles: draft.number_of_piles || 3,
				packSize: draft.pack_size || 15,
				draftStarted: draft.status === 'active',
				draftedDeckSize:
					draft.drafted_deck_size ||
					Math.floor((draft.pool_size ?? 0) / (draft.number_of_players ?? 1))
			});

			// The DO broadcasts card ids only; load the pool's cards so `applyState`
			// can rebuild the full objects the views render. Chunk under the
			// `/api/cards` per-request cap (500).
			const ids = [
				...new Set(cubes.map((c) => c.card_id).filter((id): id is number => id != null))
			];
			for (let i = 0; i < ids.length; i += 500)
				hydrateCards(await api.getCards(ids.slice(i, i + 500)));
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
			// forced-drop tests (a UI click cannot reliably race two contexts).
			(window as unknown as { __draftTest?: unknown }).__draftTest = {
				send: (action: object) => {
					if (ws.readyState === WebSocket.OPEN)
						ws.send(JSON.stringify({ type: 'action', ...action }));
				},
				drop: () => ws.close(),
				connected: () => ws.readyState === WebSocket.OPEN
			};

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
				else if (msg.type === 'presence') applyPresence(msg.users);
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

	onMount(async () => {
		if (authStore.session) {
			await setupDraft();
		} else {
			isLoading = false;
		}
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
		if (!draftStore.store.draftReady) return;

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
</svelte:head>

<svelte:window onbeforeunload={handleBeforeUnload} onunload={handleUnload} />

<RulesModal bind:isOpen={showRulesModal} draftMethod={draftStore.store.draftMethod || 'winston'} />

{#if authStore.session && !isLoading}
	<span hidden data-testid="wire-state">{wireState}</span>
{/if}

{#if socketDown}
	<div class="alert alert-warning m-4 py-2 text-sm shadow" data-testid="reconnecting" role="status">
		<span class="loading loading-spinner loading-xs"></span>
		<span class="ml-2">Reconnecting…</span>
	</div>
{/if}

<div class="bg-base-200 min-h-screen">
	{#if isLoading}
		<div class="flex items-center justify-center p-8">
			<span class="loading loading-spinner loading-lg text-primary"></span>
			<p class="ml-3">Loading draft data...</p>
		</div>
	{:else if loadError && loadError !== 'You must be logged in to participate in a draft.'}
		<div class="alert alert-error m-4 shadow-lg" role="alert">
			<div class="flex-none">
				{@html feather.icons['x-circle'].toSvg({ class: 'h-6 w-6 shrink-0 stroke-current' })}
			</div>
			<div>
				<span class="font-bold">Error:</span>
				<span>{loadError}</span>
			</div>
			<button class="btn btn-error btn-sm" onclick={loadDraftData}> Retry </button>
		</div>
	{:else if !authStore.session}
		<div class="card bg-base-200 m-6 shadow-xl">
			<div class="card-body">
				<h1 class="card-title text-3xl">Draft Room: {draftId}</h1>
				<p class="text-xl">Please login to join this draft</p>
				<LoginPrompt onLogin={handleLogin} />
			</div>
		</div>
	{:else if !draftStore.store.draftStarted}
		<div class="hero">
			<div class="hero-content text-center">
				<div class="max-w-3xl">
					<h1 class="text-primary mb-4 text-5xl font-bold">Draft Waiting Room</h1>
					<span hidden data-testid="draft-ready"
						>{draftStore.store.draftReady ? 'ready' : 'waiting'}</span
					>
					<p class="text-base-content mb-8 text-xl">Waiting for draft to start...</p>

					<div class="alert alert-info mx-auto mb-8 max-w-xl">
						<div class="flex-none">
							{@html feather.icons.info.toSvg()}
						</div>
						<div class="w-full flex-col">
							<span class="font-medium">Share this link to invite other players:</span>
							<div class="mt-2 flex w-full items-center">
								<div class="join w-full">
									<input
										readonly
										type="text"
										value={shareableUrl}
										class="join-item w-full flex-1 truncate px-4 py-2 font-mono text-sm"
									/>
									<button
										class="btn join-item btn-primary whitespace-nowrap"
										onclick={copyShareableLink}
									>
										{linkCopied ? 'Copied!' : 'Copy'}
										<span class="ml-1">
											{@html feather.icons.clipboard.toSvg({ width: 16, height: 16 })}
										</span>
									</button>
								</div>
							</div>
						</div>
					</div>

					<div class="flex w-full flex-col items-center justify-center gap-4">
						<div
							class="badge badge-lg badge-secondary text-lg font-medium"
							data-testid="presence-count"
						>
							{draftStore.store.connectedUsers}/{draftStore.store.numberOfPlayers} Players Connected
						</div>

						{#if !draftStore.store.draftReady}
							<div class="alert alert-warning w-full max-w-xl text-center">
								<div class="flex-none">
									{@html feather.icons['alert-circle'].toSvg()}
								</div>
								<span>Waiting for more players to join...</span>
							</div>
						{:else if isCreator}
							<button
								class="btn btn-primary btn-lg mt-2 w-64"
								onclick={startDraft}
								data-testid="start-draft"
							>
								<span class="flex items-center justify-center">
									Start Draft
									<span class="ml-2">
										{@html feather.icons['play-circle'].toSvg({ width: 20, height: 20 })}
									</span>
								</span>
							</button>
						{:else}
							<div class="alert alert-success w-full max-w-xl text-center">
								<div class="flex-none">
									{@html feather.icons['check-circle'].toSvg()}
								</div>
								<span>All players have joined! Waiting for host to start the draft...</span>
							</div>
						{/if}
					</div>
				</div>
			</div>
		</div>
	{:else}
		<div class="navbar bg-base-200 shadow-md">
			<div class="navbar-start">
				<p class="text-lg">Draft ID: {draftId}</p>
			</div>
			<div class="navbar-end">
				<button class="btn btn-ghost btn-sm" onclick={toggleRulesModal}>
					Rules
					<span class="ml-1">
						{@html feather.icons['help-circle'].toSvg({ width: 16, height: 16 })}
					</span>
				</button>
				<div class="badge badge-lg badge-neutral ml-2" data-testid="presence-count">
					{draftStore.store.connectedUsers}/{draftStore.store.numberOfPlayers} Connected
				</div>
			</div>
		</div>
	{/if}

	{#if authStore.session && !isLoading && !loadError}
		{#if !draftStore.store.draftStarted}
			<!-- The "Waiting for Draft to Start" card has been removed -->
		{:else if draftStore.store.allFinished || (draftStore.store.draftMethod === 'rochester' && draftStore.store.playerFinished)}
			<div class="flex w-full flex-col items-center p-6">
				<div class="alert alert-success mb-4">
					<div class="flex-none">
						{@html feather.icons['check-circle'].toSvg()}
					</div>
					<span>Draft Finished!</span>
				</div>
				<div class="card bg-base-200 w-full shadow-xl md:w-2/3 lg:w-1/3">
					<div class="card-body">
						<h2 class="card-title">Your Drafted Deck</h2>
						<CardList cube={draftStore.store.draftedDeck} showYdkDownload={true} showChart={true} />
					</div>
				</div>
			</div>
		{:else if draftStore.store.draftMethod === 'winston'}
			<WinstonDraftView />
		{:else if draftStore.store.draftMethod === 'rochester'}
			<div class="flex-1 p-6">
				<RochesterDraftView />
			</div>
		{:else if draftStore.store.draftMethod === 'grid'}
			<div class="flex-1 p-6">
				<GridDraftView />
			</div>
		{:else}
			<div class="flex w-full flex-row p-4">
				<div class="card bg-base-200 flex-1 shadow-xl">
					<div class="card-body">
						<h2 class="card-title">Unsupported Draft Type</h2>
						<p>The draft type "{draftStore.store.draftMethod}" is not currently supported.</p>
					</div>
				</div>

				<CardList cube={draftStore.store.draftedDeck} />
			</div>
		{/if}
	{/if}
</div>
