<script lang="ts">
	import { ICONS, type IconName } from './icons.ts';

	let {
		name,
		size = '24',
		class: className = ''
	}: { name: IconName; size?: string | number; class?: string } = $props();
</script>

<svg
	xmlns="http://www.w3.org/2000/svg"
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	class="feather feather-{name} {className}"
>
	{#each ICONS[name] as p, i (i)}
		{#if p.tag === 'path'}<path
				d={p.d}
				fill={p.fill ? 'currentColor' : undefined}
				stroke={p.fill ? 'none' : undefined}
			/>{:else if p.tag === 'line'}<line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} />
		{:else if p.tag === 'circle'}<circle cx={p.cx} cy={p.cy} r={p.r} />
		{:else if p.tag === 'polyline'}<polyline points={p.points} />
		{:else if p.tag === 'polygon'}<polygon points={p.points} />
		{:else if p.tag === 'rect'}<rect
				x={p.x}
				y={p.y}
				width={p.width}
				height={p.height}
				rx={p.rx}
				ry={p.ry}
			/>{/if}
	{/each}
</svg>
