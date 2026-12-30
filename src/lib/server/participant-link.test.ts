import { describe, expect, it } from 'vitest';
import { relinkParticipants } from './participant-link';

describe('relinkParticipants', () => {
	it('replaces the anonymous seat in place', () => {
		expect(relinkParticipants(['a', 'guest', 'b'], 'guest', 'owner')).toEqual(['a', 'owner', 'b']);
	});

	it('deduplicates a repeated anonymous seat', () => {
		expect(relinkParticipants(['guest', 'a', 'guest'], 'guest', 'owner')).toEqual(['owner', 'a']);
	});

	it('refuses a draft where both accounts already hold seats', () => {
		expect(relinkParticipants(['guest', 'owner'], 'guest', 'owner')).toBeNull();
	});

	it('leaves an unrelated roster unchanged', () => {
		expect(relinkParticipants(['a', 'b'], 'guest', 'owner')).toEqual(['a', 'b']);
	});
});
