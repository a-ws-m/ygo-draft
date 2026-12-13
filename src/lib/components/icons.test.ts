import { describe, expect, it } from 'vitest';
import { ICONS } from './icons.ts';

describe('ICONS', () => {
	it('fills only the brand marks, so every feather glyph stays stroke-only', () => {
		const filled = Object.entries(ICONS)
			.filter(([, primitives]) => primitives.some((p) => p.tag === 'path' && p.fill))
			.map(([name]) => name);

		expect(filled).toEqual(['discord', 'github-mark']);
	});
});
