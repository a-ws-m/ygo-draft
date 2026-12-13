/** localStorage key holding the user's explicit theme choice ("true" / "false"). */
export const THEME_STORAGE_KEY = 'storedUseDark';

/**
 * The single source of truth for the theme: an explicit stored preference wins,
 * otherwise the OS preference. Both the applied `.dark` class and the switcher's
 * checked state derive from this value — there is no second decision anywhere.
 */
export function resolveDarkMode(stored: string | null, osDark: boolean): boolean {
	return stored === null ? osDark : stored === 'true';
}
