import { describe, expect, it } from 'vitest';
import { isDisplayNameAllowed } from './profanity.ts';

describe('isDisplayNameAllowed', () => {
	it('allows ordinary names and handles', () => {
		for (const name of [
			'Alice',
			'Blue-Eyes-99',
			'duelist_01',
			'Seto Kaiba',
			'Cassandra',
			'Analyst',
			'Scunthorpe'
		]) {
			expect(isDisplayNameAllowed(name), name).toBe(true);
		}
	});

	it('rejects clear profanity', () => {
		for (const name of ['fuck', 'shit', 'bitch', 'asshole']) {
			expect(isDisplayNameAllowed(name), name).toBe(false);
		}
	});

	it('rejects obfuscated profanity', () => {
		expect(isDisplayNameAllowed('sh1t')).toBe(false);
		expect(isDisplayNameAllowed('@sshole')).toBe(false);
	});
});
