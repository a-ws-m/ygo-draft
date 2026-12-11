<script lang="ts">
	/**
	 * TEMPORARY (F2): a scratch board that renders every `ui/` primitive in every
	 * variant so the new component layer can be eyeballed in light + dark while
	 * daisyUI is still the live styling. Delete at the end of the redesign.
	 */
	import { onMount } from 'svelte';
	import Button from '#lib/ui/Button.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import Card from '#lib/ui/Card.svelte';
	import Panel from '#lib/ui/Panel.svelte';
	import Section from '#lib/ui/Section.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Pill from '#lib/ui/Pill.svelte';
	import SeatBadge from '#lib/ui/SeatBadge.svelte';
	import Alert from '#lib/ui/Alert.svelte';
	import Loading from '#lib/ui/Loading.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Field from '#lib/ui/Field.svelte';
	import Input from '#lib/ui/Input.svelte';
	import Textarea from '#lib/ui/Textarea.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Checkbox from '#lib/ui/Checkbox.svelte';
	import Radio from '#lib/ui/Radio.svelte';
	import FileInput from '#lib/ui/FileInput.svelte';
	import ButtonGroup from '#lib/ui/ButtonGroup.svelte';
	import Join from '#lib/ui/Join.svelte';
	import Tooltip from '#lib/ui/Tooltip.svelte';

	let dark = $state(false);
	let modalOpen = $state(false);
	let text = $state('INVITE-2F7K');
	let area = $state('');
	let checked = $state(true);
	let era = $state('progression');
	let radio = $state('main');

	function toggleDark(next: boolean) {
		dark = next;
		document.documentElement.classList.toggle('dark', next);
	}

	onMount(() => {
		// Seed from the OS preference once; the toggle drives the `.dark` class
		// the F1 tokens listen to.
		const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
		dark = prefersDark;
		document.documentElement.classList.toggle('dark', prefersDark);
	});
</script>

<svelte:head>
	<title>UI primitives — preview (temporary)</title>
</svelte:head>

<div
	data-testid="ui-preview"
	class="bg-surface px-page-margin py-section font-body text-on-surface min-h-screen"
>
	<div class="max-w-site gap-gutter-xl mx-auto flex flex-col" style="max-width:1200px">
		<div
			class="gap-gutter-md rounded-card border-ink bg-secondary-container p-gutter-md text-on-secondary-container shadow-ink-sm flex flex-wrap items-center justify-between border-2"
		>
			<div>
				<p class="font-display text-title-lg">Temporary F2 preview</p>
				<p class="text-body-md">
					The new <code>src/lib/ui/</code> primitives, every variant, light + dark. Removed at the end
					of the redesign.
				</p>
			</div>
			<ButtonGroup>
				<Button variant={dark ? 'ghost' : 'primary'} size="sm" onclick={() => toggleDark(false)}>
					Light
				</Button>
				<Button variant={dark ? 'primary' : 'ghost'} size="sm" onclick={() => toggleDark(true)}>
					Dark
				</Button>
			</ButtonGroup>
		</div>

		<Section
			title="Buttons"
			description="Five variants × three sizes, plus loading, disabled, icons."
		>
			<div class="gap-gutter-md flex flex-wrap items-center">
				<Button variant="primary">Open Room</Button>
				<Button variant="secondary">Copy Invite Link</Button>
				<Button variant="tertiary" icon="download">Export .YDK</Button>
				<Button variant="ghost">Cancel</Button>
				<Button variant="danger">Leave Pod</Button>
			</div>
			<div class="mt-gutter-md gap-gutter-md flex flex-wrap items-center">
				<Button size="sm" variant="primary">Small</Button>
				<Button size="md" variant="primary">Medium</Button>
				<Button size="lg" variant="primary">Large</Button>
				<Button variant="primary" icon="play-circle">Start Draft</Button>
				<Button variant="secondary" icon="users" iconPosition="trailing">Add Bot</Button>
				<Button variant="primary" loading>Starting…</Button>
				<Button variant="primary" disabled>Disabled</Button>
			</div>
			<div class="mt-gutter-md gap-gutter-md flex flex-wrap items-center">
				<IconButton icon="x" label="Remove" />
				<IconButton icon="search" label="Search" variant="primary" />
				<IconButton icon="menu" label="Menu" size="sm" />
				<IconButton icon="trash" label="Delete" variant="danger" size="lg" />
				<IconButton icon="github" label="GitHub" variant="ghost" />
			</div>
		</Section>

		<Section
			title="Cards"
			description="Elevated surface, quiet tonal panel, and the interactive picker."
		>
			<div class="gap-gutter-md grid sm:grid-cols-2 lg:grid-cols-3">
				<Card>
					<h3 class="font-display text-title-lg">Surface</h3>
					<p class="text-body-md text-on-surface-variant">2px ink border, 4px offset shadow.</p>
				</Card>
				<Card variant="tonal">
					<h3 class="font-display text-title-lg">Tonal</h3>
					<p class="text-body-md text-on-surface-variant">
						1px outline, no shadow — the quiet panel.
					</p>
				</Card>
				<Card variant="interactive" padding={false}>
					<div
						class="rounded-t-card bg-surface-container flex aspect-[16/10] items-center justify-center"
					>
						<span class="font-body text-label-lg text-on-surface-variant">Hover to lift</span>
					</div>
					<div class="p-gutter-md">
						<h3 class="font-display text-title-lg">Interactive</h3>
						<p class="text-body-md text-on-surface-variant">Lift + shadow grow on hover.</p>
					</div>
				</Card>
			</div>
		</Section>

		<Section title="Panel">
			<Panel title="Draft Rules">
				<dl class="divide-outline-variant text-body-md divide-y">
					<div class="py-gutter-sm flex items-center justify-between">
						<dt class="text-on-surface-variant">Draft method</dt>
						<dd class="font-brand-mono text-mono-sm text-on-surface tabular-nums">Rochester</dd>
					</div>
					<div class="py-gutter-sm flex items-center justify-between">
						<dt class="text-on-surface-variant">Pool size</dt>
						<dd class="font-brand-mono text-mono-sm text-on-surface tabular-nums">360</dd>
					</div>
				</dl>
			</Panel>
		</Section>

		<Section title="Badges, pills, seats">
			<div class="gap-gutter-sm flex flex-wrap items-center">
				<Badge variant="neutral">Not Ready</Badge>
				<Badge variant="primary">Host</Badge>
				<Badge variant="secondary">Waiting</Badge>
				<Badge variant="success">Ready</Badge>
				<Badge variant="warning">YDK ready</Badge>
				<Badge variant="error">Failed</Badge>
				<Badge variant="outline">Anime</Badge>
			</div>
			<div class="mt-gutter-md gap-gutter-sm flex flex-wrap items-center">
				<Badge size="sm" variant="success">sm</Badge>
				<Badge size="md" variant="success">md</Badge>
				<Badge size="lg" variant="success">lg</Badge>
			</div>
			<div class="mt-gutter-md gap-gutter-sm flex flex-wrap items-center">
				<Pill>CUBE-84</Pill>
				<Pill variant="primary">3 Packs × 15</Pill>
				<Pill variant="muted">00:48</Pill>
			</div>
			<div class="mt-gutter-md gap-gutter-sm flex flex-wrap items-center">
				<SeatBadge n={1} />
				<SeatBadge n={2} variant="secondary" label="Host seat" />
				<SeatBadge n={3} variant="you" label="Your seat" />
			</div>
		</Section>

		<Section title="Alerts">
			<div class="gap-gutter-md grid">
				<Alert variant="info" title="Invite code">Share the room code to let friends join.</Alert>
				<Alert variant="success" title="Draft complete">Every seat exported a legal deck.</Alert>
				<Alert variant="warning" title="Waiting on seats">2 of 6 seats are still open.</Alert>
				<Alert variant="error" title="Upload failed">The CSV could not be parsed.</Alert>
			</div>
		</Section>

		<Section title="Loading">
			<div class="gap-gutter-lg flex flex-wrap items-center">
				<Loading size="sm" />
				<Loading size="md" />
				<Loading size="lg" />
				<Loading label="Loading captcha…" />
			</div>
		</Section>

		<Section title="Modal">
			<Button onclick={() => (modalOpen = true)}>Open modal</Button>
			<Modal bind:open={modalOpen} title="Start draft early?" size="md">
				{#snippet footer()}
					<Button variant="ghost" onclick={() => (modalOpen = false)}>Cancel</Button>
					<Button variant="primary" onclick={() => (modalOpen = false)}>Start anyway</Button>
				{/snippet}
				<p>Only 2 of the 6 seats are filled. You can start now and leave the rest empty.</p>
			</Modal>
		</Section>

		<Section title="Form controls">
			<div class="gap-gutter-md grid sm:grid-cols-2">
				<Field label="Cube name" hint="Shown to everyone in the pod." id="f-name">
					<Input id="f-name" placeholder="Magnum Opus" />
				</Field>
				<Field label="Invite code" id="f-code">
					<Input id="f-code" bind:value={text} />
				</Field>
				<Field label="Notes" hint="Optional deck notes." id="f-notes">
					<Textarea id="f-notes" bind:value={area} placeholder="Add notes…"></Textarea>
				</Field>
				<Field label="Era" id="f-era">
					<Select id="f-era" bind:value={era}>
						<option value="cube">Cube</option>
						<option value="progression">Progression</option>
						<option value="battle">Battle Pack</option>
					</Select>
				</Field>
				<Field label="Cube file" hint="CSV or YDK." id="f-file">
					<FileInput id="f-file" accept=".csv,.ydk" />
				</Field>
				<Field label="Options">
					<div class="gap-gutter-sm flex flex-col">
						<Checkbox bind:checked label="Include side deck" />
						<Checkbox label="Disabled option" disabled />
					</div>
				</Field>
			</div>
			<div class="mt-gutter-md gap-gutter-lg flex">
				<Radio bind:group={radio} value="main" name="zone" label="Main" />
				<Radio bind:group={radio} value="extra" name="zone" label="Extra" />
				<Radio bind:group={radio} value="side" name="zone" label="Side" />
			</div>
			<div class="mt-gutter-md max-w-md">
				<Field label="Error state" error="Cube name is required." id="f-err">
					<Input id="f-err" invalid value="???" />
				</Field>
			</div>
		</Section>

		<Section title="Button group / Join">
			<div class="gap-gutter-lg flex flex-wrap items-center">
				<ButtonGroup>
					<Button variant="primary">Cards</Button>
					<Button variant="ghost">List</Button>
					<Button variant="ghost">Carousel</Button>
				</ButtonGroup>
				<ButtonGroup>
					<Button variant="ghost">+</Button>
					<Button variant="ghost">−</Button>
				</ButtonGroup>
				<ButtonGroup vertical>
					<Button variant="ghost">Up</Button>
					<Button variant="ghost">Down</Button>
				</ButtonGroup>
				<Join>
					<Button variant="ghost">One</Button>
					<Button variant="ghost">Two</Button>
				</Join>
			</div>
		</Section>

		<Section title="Tooltip">
			<div class="gap-gutter-lg flex flex-wrap items-center">
				<Tooltip content="<strong>Exports</strong> the current deck as a .YDK file.">
					<Button variant="secondary">Hover me (prop content)</Button>
				</Tooltip>
				<Tooltip>
					<Button variant="secondary">Hover me (.tooltip-content)</Button>
					<span class="tooltip-content hidden">
						Sourced from the <code>.tooltip-content</code> child, as tippy does today.
					</span>
				</Tooltip>
			</div>
		</Section>
	</div>
</div>
