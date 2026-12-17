import { describe, expect, it } from 'vitest';
import { formatCardsFromDatabase } from './cardService.ts';

describe('formatCardsFromDatabase', () => {
	it('preserves cube role metadata and the builder role key', () => {
		const [card] = formatCardsFromDatabase([
			{
				id: 123,
				name: 'Role Card',
				type: 'Effect Monster',
				api_data: {
					type: 'Effect Monster',
					desc: '',
					race: 'Warrior',
					misc_info: []
				},
				index: 7,
				bundle_parent_index: 3,
				is_free: true,
				role_key: '123::free'
			}
		]);

		expect(card).toMatchObject({
			id: 123,
			index: 7,
			bundle_parent_index: 3,
			is_free: true,
			isFree: true,
			role_key: '123::free'
		});
	});
});
