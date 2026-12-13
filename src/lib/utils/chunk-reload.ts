/**
 * A lazy `import()` fails when its chunk is no longer on the server — the tab
 * kept an old manifest across a deploy. Chromium, Firefox and WebKit each word
 * that failure differently, so we match only these exact phrasings. Anything
 * else (a generic runtime error, a network blip) must never trigger a reload.
 */
const CHUNK_LOAD_ERROR_PATTERNS = [
	'failed to fetch dynamically imported module', // Chromium
	'error loading dynamically imported module', // Firefox
	'importing a module script failed' // WebKit
];

/** `sessionStorage` key holding the app version we last reloaded *from*. */
export const CHUNK_RELOAD_FLAG = 'chunk-reload-from-version';

/** True when a thrown/rejected message is a missing-chunk failure. */
export function isChunkLoadError(message: string): boolean {
	const lower = message.toLowerCase();
	return CHUNK_LOAD_ERROR_PATTERNS.some((pattern) => lower.includes(pattern));
}

/**
 * Reload only when we have not already reloaded away from this exact build.
 * A genuinely broken deploy would otherwise reload the tab forever: we record
 * the version we reload from, so once the tab is back on that same (still
 * broken) version a second failure is ignored. A reload that lands on a *new*
 * build clears the flag, because the versions no longer match.
 */
export function shouldReloadForChunkError(
	attemptedVersion: string | null,
	currentVersion: string
): boolean {
	return attemptedVersion !== currentVersion;
}
