import { describe, expect, it } from 'vitest';
import { convertToYdk, toYdke } from './ydkExporter.ts';

/** A main-deck card (`type` routes it to the main section). */
const main = (id: number, quantity = 1) => ({ id, quantity, apiData: { type: 'Effect Monster' } });
/** An Extra Deck card (`type` routes it to the extra section). */
const extra = (id: number, quantity = 1) => ({ id, quantity, apiData: { type: 'Fusion Monster' } });

describe('toYdke', () => {
	it('base64-encodes a passcode as uint32 little-endian', () => {
		// 89631139 = 0x0557a9a3 → bytes A3 A9 57 05 → "o6lXBQ=="
		expect(toYdke([main(89631139)])).toBe('ydke://o6lXBQ==!!');
	});

	it('repeats by quantity and splits main/extra with `!`, side empty', () => {
		// main 1,1 → "AQAAAAEAAAA="; extra 10 → "CgAAAA=="; no side → trailing "!"
		expect(toYdke([main(1, 2), extra(10)])).toBe('ydke://AQAAAAEAAAA=!CgAAAA==!');
	});

	it('renders every empty section as an empty string', () => {
		expect(toYdke([])).toBe('ydke://!!');
	});
});

describe('convertToYdk', () => {
	it('still repeats by quantity and splits main/extra', () => {
		expect(convertToYdk([main(1, 2), extra(10)])).toBe(
			'#created by YGO Draft\n#main\n1\n1\n#extra\n10\n'
		);
	});
});
