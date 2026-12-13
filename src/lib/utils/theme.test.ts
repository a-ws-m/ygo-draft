import { describe, expect, it } from 'vitest';
import { resolveDarkMode } from './theme.ts';

describe('resolveDarkMode', () => {
	it('uses an explicit stored preference in both directions', () => {
		expect(resolveDarkMode('true', false)).toBe(true);
		expect(resolveDarkMode('false', true)).toBe(false);
	});

	it('follows the OS preference when nothing is stored', () => {
		expect(resolveDarkMode(null, true)).toBe(true);
		expect(resolveDarkMode(null, false)).toBe(false);
	});
});
