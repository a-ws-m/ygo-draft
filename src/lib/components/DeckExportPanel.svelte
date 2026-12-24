<script lang="ts">
	import { convertToYdk, downloadYdkFile, toYdke, type DeckCard } from '#lib/utils/ydkExporter.ts';
	import Button from '#lib/ui/Button.svelte';
	import Panel from '#lib/ui/Panel.svelte';

	let {
		deck = [],
		side = [],
		extra
	}: { deck?: DeckCard[]; side?: DeckCard[]; extra?: DeckCard[] } = $props();

	// Every client is "copy the code / import the file": none exposes a public
	// import API and none of these links starts a duel, so the copy stays factual.
	// Nexus is listed first — browser-only, no install.
	const clients = [
		{
			id: 'nexus',
			name: 'Dueling Nexus',
			platform: 'Browser · no install',
			url: 'https://duelingnexus.com/',
			steps: [
				'Decks → Upload Deck (.ydk) or paste the code.',
				'To duel someone: one player hosts a Custom Game and shares the duelingnexus.com/game/… link for the other to open.'
			]
		},
		{
			id: 'edopro',
			name: 'EDOPro (Project Ignis)',
			platform: 'Desktop',
			url: 'https://projectignis.github.io/download.html',
			steps: ['Drag the .ydk onto the main menu, or paste the deck code in the deck editor.']
		},
		{
			id: 'omega',
			name: 'YGO Omega',
			platform: 'Desktop · mobile',
			url: 'https://www.duelistsunite.org/',
			steps: ['Deck Manager → Import, then paste the deck code.']
		},
		{
			id: 'duelingbook',
			name: 'Dueling Book',
			platform: 'Browser · manual',
			url: 'https://www.duelingbook.com/',
			steps: ['Paste the code in the Deck Constructor.']
		}
	];

	const empty = $derived(deck.length === 0 && side.length === 0 && (extra?.length ?? 0) === 0);
	// Short-lived confirmation; the aria-live region reads it out for screen readers.
	let status = $state('');
	let resetTimer: ReturnType<typeof setTimeout> | null = null;

	async function copyDeckCode() {
		try {
			await navigator.clipboard.writeText(toYdke(deck, side, extra));
			status = 'Deck code copied to clipboard.';
		} catch (error) {
			console.error('Could not copy deck code:', error);
			status = 'Could not copy the deck code.';
		}
		if (resetTimer) clearTimeout(resetTimer);
		resetTimer = setTimeout(() => (status = ''), 3000);
	}
</script>

<Panel title="Take this deck to a dueling client">
	<div class="gap-gutter-md flex flex-col">
		<p class="font-body text-body-md text-on-surface-variant">
			No client has a public deck-import API, and none of these links starts a duel for you. Copy
			the deck code (or download the .ydk), then import it in the client you use.
		</p>

		<div class="gap-gutter-sm flex flex-wrap items-center">
			<Button variant="primary" icon="clipboard" onclick={copyDeckCode} disabled={empty}>
				Copy deck code
			</Button>
			<Button
				variant="secondary"
				icon="download"
				onclick={() => downloadYdkFile(convertToYdk(deck, side, extra))}
				disabled={empty}
			>
				Download .ydk
			</Button>
			<span class="font-body text-label-sm text-on-surface-variant" aria-live="polite">
				{status}
			</span>
		</div>

		<div class="gap-gutter-sm flex flex-col">
			{#each clients as client (client.id)}
				<details class="rounded-base border-outline-variant bg-surface-lowest border">
					<summary
						class="gap-gutter-sm p-gutter-sm font-body text-body-md text-on-surface flex cursor-pointer items-center justify-between font-semibold"
					>
						<span>{client.name}</span>
						<span class="font-body text-label-sm text-on-surface-variant font-normal">
							{client.platform}
						</span>
					</summary>
					<div
						class="gap-gutter-sm px-gutter-sm pb-gutter-sm font-body text-body-md text-on-surface-variant flex flex-col"
					>
						{#each client.steps as step, i (i)}
							<p>{step}</p>
						{/each}
						<div class="gap-gutter-sm flex flex-wrap items-center">
							<Button
								variant="secondary"
								size="sm"
								icon="clipboard"
								onclick={copyDeckCode}
								disabled={empty}
							>
								Copy deck code
							</Button>
							<a
								class="hover:text-primary-container text-label-sm font-semibold text-[var(--primary)] underline underline-offset-2"
								href={client.url}
								target="_blank"
								rel="noopener noreferrer"
							>
								{client.name}
							</a>
						</div>
					</div>
				</details>
			{/each}
		</div>
	</div>
</Panel>
