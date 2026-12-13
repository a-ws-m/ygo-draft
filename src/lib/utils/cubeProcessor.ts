import Papa from 'papaparse';
import { fetchCardData, formatCardsFromDatabase } from '#lib/services/cardService.ts';
import { localTimestamp } from './ydkExporter.ts';

/** A processed cube, plus the rarity metadata the form reads off the array. */
export interface ProcessedCube extends Array<any> {
	hasCustomRarities?: boolean;
	cardsWithoutCustomRarity?: any[];
}

export async function processCubeFile(file: File): Promise<ProcessedCube> {
	const text = await file.text();

	// Parse the CSV using PapaParse
	const { data, errors } = Papa.parse<string[]>(text, {
		skipEmptyLines: true
	});

	if (errors.length > 0) {
		throw new Error(`CSV parsing errors: ${errors.map((e) => e.message).join(', ')}`);
	}

	// Check if the file contains custom rarities (5 columns)
	const hasCustomRarities = data.some((columns) => columns.length === 5);

	// Validate and extract card IDs from each row
	const cardEntries = data.map((columns) => {
		// Support both 4-column and 5-column formats
		if (columns.length !== 4 && columns.length !== 5) {
			throw new Error(`Invalid row format: "${columns.join(',')}". Expected 4 or 5 columns.`);
		}

		const [id, name, type, quantity, customRarity] = columns.map((col) => col?.trim());

		if (!id || !name || !type || isNaN(Number(quantity))) {
			throw new Error(`Invalid data in row: "${columns.join(',')}". Ensure all fields are valid.`);
		}

		// Parse custom rarity if available
		let parsedCustomRarity = null;
		if (customRarity) {
			const lowerRarity = customRarity.toLowerCase();
			if (['common', 'c'].includes(lowerRarity)) {
				parsedCustomRarity = 'Common';
			} else if (['rare', 'r'].includes(lowerRarity)) {
				parsedCustomRarity = 'Rare';
			} else if (['super rare', 'sr'].includes(lowerRarity)) {
				parsedCustomRarity = 'Super Rare';
			} else if (['ultra rare', 'ur'].includes(lowerRarity)) {
				parsedCustomRarity = 'Ultra Rare';
			}
		}

		return {
			id: Number(id),
			name,
			type,
			quantity: Number(quantity),
			custom_rarity: parsedCustomRarity
		};
	});

	// Extract all unique card IDs for fetching
	const cardIds = [...new Set(cardEntries.map((entry) => entry.id))];

	// Fetch card data through the `/api` boundary (server populates missing cards)
	const { cards, error } = await fetchCardData(cardIds);

	if (error) {
		throw new Error(`Failed to fetch card data: ${error}`);
	}

	// Create a map for quick lookups of card data
	const cardMap = new Map(cards.map((card) => [card.id, card]));

	// Create an array of card data objects with quantities for batch processing
	const cardsToFormat = [];

	for (const entry of cardEntries) {
		const cardData = cardMap.get(entry.id);

		if (!cardData) {
			throw new Error(
				`Card ID ${entry.id} not found in the card database (the id may be mistyped or the card removed).`
			);
		}

		// The CSV's card id is authoritative. YGOProDeck occasionally renames a
		// card, which must not abort the upload — warn and keep the current name.
		if (cardData.name !== entry.name) {
			console.warn(
				`YGOProDeck renamed card ${entry.id} ("${entry.name}" -> "${cardData.name}") — uploading under the current name.`
			);
		}

		cardsToFormat.push({
			...cardData,
			quantity: entry.quantity,
			custom_rarity: entry.custom_rarity
		});
	}

	// Format all cards in a single batch operation
	const cube = (await formatCardsFromDatabase(cardsToFormat)) as ProcessedCube;

	// Add custom_rarity flag for the form to detect
	if (hasCustomRarities) {
		cube.hasCustomRarities = true;
		cube.cardsWithoutCustomRarity = cube.filter((card) => !card.custom_rarity);
	}

	return cube;
}

/** The minimum card shape the CSV exporter reads. */
export interface CsvRow {
	id: number;
	name: string;
	type: string;
	quantity?: number;
	custom_rarity?: string | null;
}

/** RFC 4180: quote a field holding a comma, quote, CR/LF, or edge whitespace. */
function csvField(value: string | number): string {
	const text = String(value);
	return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Serialises a cube to the exact CSV shape `processCubeFile` reads back:
 * `id,name,type,quantity`, plus a `customRarity` column only when a card carries
 * one. No header row — the importer rejects one. A leading UTF-8 BOM is included
 * because Excel needs it and PapaParse strips it on re-import.
 */
export function cubeToCsv(cards: CsvRow[]): string {
	const withRarity = cards.some((card) => card.custom_rarity);
	return (
		'\uFEFF' +
		cards
			.map((card) => {
				const fields: Array<string | number> = [card.id, card.name, card.type, card.quantity ?? 1];
				if (withRarity) fields.push(card.custom_rarity ?? '');
				return fields.map(csvField).join(',');
			})
			.map((row) => `${row}\r\n`)
			.join('')
	);
}

/** Downloads the cube as `<slug>-<timestamp>.csv`, stamped by the shared helper. */
export function downloadCubeCsv(cards: CsvRow[], cubeName: string): void {
	const slug =
		cubeName
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '') || 'cube';

	const blob = new Blob([cubeToCsv(cards)], { type: 'text/csv;charset=utf-8' });
	const url = URL.createObjectURL(blob);

	const a = document.createElement('a');
	a.href = url;
	a.download = `${slug}-${localTimestamp()}.csv`;
	document.body.appendChild(a);
	a.click();

	// Clean up
	setTimeout(() => {
		document.body.removeChild(a);
		URL.revokeObjectURL(url);
	}, 0);
}
