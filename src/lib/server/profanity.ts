import { RegExpMatcher, englishDataset, englishRecommendedTransformers } from 'obscenity';

/**
 * Server-only profanity check for player-chosen display names.
 *
 * The matcher is built once at module scope — cheap, pure JS, and fine on
 * Workers. `englishRecommendedTransformers` folds case, leetspeak and confusables
 * and skips non-alphabetic characters, while the dataset's built-in whitelist
 * keeps Scunthorpe-style collisions clean ("Cassandra", "Analyst", "Scunthorpe"
 * all pass) without whitelisting bare words like "ass" or "muff".
 */
const matcher = new RegExpMatcher({
	...englishDataset.build(),
	...englishRecommendedTransformers
});

/** True when `name` contains no profanity and is safe to display. */
export function isDisplayNameAllowed(name: string): boolean {
	return !matcher.hasMatch(name);
}
