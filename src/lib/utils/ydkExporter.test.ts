import { describe, expect, it } from 'vitest';
import { convertToYdk, toYdke } from './ydkExporter.ts';

/** A main-deck card (`type` routes it to the main section). */
const main = (id: number, quantity = 1) => ({ id, quantity, apiData: { type: 'Effect Monster' } });
/** An Extra Deck card (`type` routes it to the extra section). */
const extra = (id: number, quantity = 1) => ({ id, quantity, apiData: { type: 'Fusion Monster' } });
/** A Pendulum monster: Main Deck unless its type is also Fusion/Synchro/Xyz/Link. */
const pendulumMain = (id: number, quantity = 1) => ({
	id,
	quantity,
	apiData: { type: 'Pendulum Effect Monster' }
});
/** A Pendulum-Fusion: still an Extra Deck card. */
const pendulumExtra = (id: number, quantity = 1) => ({
	id,
	quantity,
	apiData: { type: 'Pendulum Effect Fusion Monster' }
});

describe('toYdke', () => {
	it('base64-encodes a passcode as uint32 little-endian', () => {
		// 89631139 = 0x0557a9a3 → bytes A3 A9 57 05 → "o6lXBQ=="
		expect(toYdke([main(89631139)])).toBe('ydke://o6lXBQ==!!!');
	});

	it('repeats by quantity and splits main/extra with `!`, side empty', () => {
		// main 1,1 → "AQAAAAEAAAA="; extra 10 → "CgAAAA=="; no side → trailing "!"
		expect(toYdke([main(1, 2), extra(10)])).toBe('ydke://AQAAAAEAAAA=!CgAAAA==!!');
	});

	it('keeps Pendulum monsters in main, but Pendulum-Fusions in extra', () => {
		expect(toYdke([pendulumMain(1, 2), pendulumExtra(10)])).toBe('ydke://AQAAAAEAAAA=!CgAAAA==!!');
	});

	it('routes an explicit extra deck verbatim, without type inference', () => {
		// A Fusion listed in main stays in the main section when extra is explicit.
		expect(toYdke([extra(10)], [], [main(20)])).toBe('ydke://CgAAAA==!FAAAAA==!!');
	});

	it('renders every empty section as an empty string', () => {
		expect(toYdke([])).toBe('ydke://!!!');
	});

	it('puts every side card in the third flat section, including Extra Deck types', () => {
		expect(toYdke([], [main(1)])).toBe('ydke://!!AQAAAA==!');
		expect(toYdke([], [extra(10), main(20)])).toBe('ydke://!!CgAAABQAAAA=!');
	});
});

describe('convertToYdk', () => {
	it('still repeats by quantity and splits main/extra', () => {
		expect(convertToYdk([main(1, 2), extra(10)])).toBe(
			'#created by YGO Draft\n#main\n1\n1\n#extra\n10\n'
		);
	});

	it('writes an explicit extra deck instead of inferring from type', () => {
		expect(convertToYdk([extra(10)], [], [main(20)])).toBe(
			'#created by YGO Draft\n#main\n10\n#extra\n20\n'
		);
	});

	it('keeps Pendulum monsters in #main and Pendulum-Fusions in #extra', () => {
		expect(convertToYdk([pendulumMain(1), pendulumExtra(10)])).toBe(
			'#created by YGO Draft\n#main\n1\n#extra\n10\n'
		);
	});

	it('writes a flat !side section and keeps Extra Deck types out of #extra', () => {
		expect(convertToYdk([main(1)], [extra(10), main(20)])).toBe(
			'#created by YGO Draft\n#main\n1\n#extra\n!side\n10\n20\n'
		);
	});
});
