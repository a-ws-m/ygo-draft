import { describe, expect, it } from 'vitest';
import { isChunkLoadError, shouldReloadForChunkError } from './chunk-reload.ts';

describe('isChunkLoadError', () => {
	it('matches each browser’s missing-chunk wording', () => {
		expect(
			isChunkLoadError('Failed to fetch dynamically imported module: https://x/_app/chunks/a.js')
		).toBe(true);
		expect(isChunkLoadError('error loading dynamically imported module')).toBe(true);
		expect(isChunkLoadError('Importing a module script failed.')).toBe(true);
	});

	it('ignores unrelated errors', () => {
		expect(isChunkLoadError('Failed to fetch')).toBe(false);
		expect(isChunkLoadError('TypeError: x is not a function')).toBe(false);
		expect(isChunkLoadError('')).toBe(false);
	});
});

describe('shouldReloadForChunkError', () => {
	it('reloads the first time, and whenever the build has changed', () => {
		expect(shouldReloadForChunkError(null, 'a')).toBe(true);
		expect(shouldReloadForChunkError('a', 'b')).toBe(true);
	});

	it('does not reload again for the same build', () => {
		expect(shouldReloadForChunkError('b', 'b')).toBe(false);
	});
});
