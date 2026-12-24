import { describe, expect, it } from 'vitest';
import { nextDraftStatus } from './draftStatusCore.ts';

describe('nextDraftStatus', () => {
	const rochester = Symbol('rochester');
	const winston = Symbol('winston');

	it('lets a newer owner replace the message', () => {
		const a = nextDraftStatus(null, rochester, { text: 'a', tone: 'info' });
		const b = nextDraftStatus(a, winston, { text: 'b', tone: 'warning' });
		expect(b).toMatchObject({ text: 'b', tone: 'warning' });
		expect(b?.owner).toBe(winston);
	});

	it('ignores a clear from an owner that no longer holds the slot', () => {
		const a = nextDraftStatus(null, rochester, { text: 'a', tone: 'info' });
		const b = nextDraftStatus(a, winston, { text: 'b', tone: 'info' });
		expect(nextDraftStatus(b, rochester, null)).toBe(b);
	});

	it('clears the slot for its current owner', () => {
		const a = nextDraftStatus(null, rochester, { text: 'a', tone: 'info' });
		expect(nextDraftStatus(a, rochester, null)).toBeNull();
	});
});
