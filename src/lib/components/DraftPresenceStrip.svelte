<script lang="ts">
	import * as draftStore from '#lib/stores/draftStore.svelte.ts';
	import Avatar from './Avatar.svelte';

	interface Props {
		class?: string;
	}

	let { class: className = '' }: Props = $props();

	const participants = $derived(draftStore.store.participants);
	const method = $derived(draftStore.store.draftMethod);
	const online = $derived(new Set(draftStore.store.presenceUsers.map((user) => user.id)));
	const active = $derived(!draftStore.store.allFinished);

	/** Who is on the clock. Rochester is simultaneous, so it tracks the round's picks. */
	function seatState(index: number): 'acting' | 'selected' | 'waiting' | null {
		if (!active) return null;
		if (method === 'grid' || method === 'winston') {
			return draftStore.store.currentPlayer === index ? 'acting' : null;
		}
		if (method === 'rochester') {
			return draftStore.store.selectedPlayers.includes(index) ? 'selected' : 'waiting';
		}
		return null; // async: presence only
	}

	const outline: Record<'acting' | 'selected' | 'waiting', string> = {
		acting: 'outline-2 outline-offset-2 outline-[var(--primary)]',
		selected: 'outline-2 outline-offset-2 outline-[var(--tertiary)]',
		waiting: 'outline-2 outline-offset-2 outline-dashed outline-[var(--outline)]'
	};

	function status(index: number, isOnline: boolean): string {
		const seat = seatState(index);
		const seatLabel =
			seat === 'acting'
				? 'Current turn'
				: seat === 'selected'
					? 'Selected this round'
					: seat === 'waiting'
						? 'Choosing…'
						: null;
		const labels = [
			isOnline ? 'Online' : 'Not connected',
			seatLabel,
			draftStore.store.participants[index] === draftStore.store.userId ? 'You' : null
		];
		return labels.filter(Boolean).join(' · ');
	}
</script>

<div
	class={['gap-gutter-xs flex items-center', className]}
	role="list"
	aria-label="Players in this draft"
	data-testid="presence-strip"
>
	{#each participants as id, index (id)}
		{@const profile = draftStore.userProfile(id)}
		{@const name = draftStore.playerName(id)}
		{@const isOnline = online.has(id)}
		{@const seat = seatState(index)}
		{@const statusLabel = status(index, isOnline)}
		<span
			class={['relative inline-flex rounded-full', seat && outline[seat]]}
			role="listitem"
			title="{name} · {statusLabel}"
			aria-label="{name} · {statusLabel}"
		>
			<Avatar cardId={profile?.pfp_card_id ?? null} crop={profile?.pfp_crop} {name} size={30} />
			<span
				class={[
					'border-surface absolute right-0 bottom-0 block h-2.5 w-2.5 rounded-full border-2',
					isOnline ? 'bg-tertiary' : 'bg-outline-variant'
				]}
				aria-hidden="true"
			></span>
		</span>
	{/each}
</div>
