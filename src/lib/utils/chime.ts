/**
 * Page-context "it's your turn" chime.
 *
 * Only ever plays while the draft page is open in a hidden tab; a user with the
 * app closed is reached by Web Push instead (whose sound is the OS default — we
 * deliberately put no custom sound on that path). The server skips push for any
 * connected socket for the same reason: one nudge per turn.
 *
 * Browsers block audio until a page has had a user gesture, so `armChime()` is
 * wired to the first pointer/key event and the context stays suspended (silent)
 * until then.
 */

const STORAGE_PREFIX = 'draftChime:';

let context: AudioContext | null = null;

/** Whether this account wants the sound on this device (default: on). */
export function chimeEnabled(userId: string | undefined): boolean {
	if (typeof localStorage === 'undefined' || !userId) return true;
	return localStorage.getItem(STORAGE_PREFIX + userId) !== 'off';
}

export function setChimeEnabled(userId: string | undefined, enabled: boolean): void {
	if (typeof localStorage === 'undefined' || !userId) return;
	localStorage.setItem(STORAGE_PREFIX + userId, enabled ? 'on' : 'off');
}

/**
 * Create (or resume) the audio context. Must run from a user gesture — call it
 * from the layout's first pointer/key handler. Safe to call repeatedly.
 */
export function armChime(): void {
	if (typeof window === 'undefined') return;
	const AudioContextCtor =
		window.AudioContext ??
		(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
	if (!AudioContextCtor) return;
	context ??= new AudioContextCtor();
	if (context.state === 'suspended') void context.resume().catch(() => {});
}

/**
 * Play a short two-note chime. Silent no-op when the context was never armed
 * (no gesture yet) or the browser has no Web Audio — never throws.
 */
export function playChime(): void {
	if (!context || context.state !== 'running') return;
	try {
		const start = context.currentTime;
		for (const [note, offset] of [
			[880, 0],
			[1174.66, 0.12]
		] as const) {
			const oscillator = context.createOscillator();
			const gain = context.createGain();
			oscillator.type = 'triangle';
			oscillator.frequency.value = note;
			// Short attack, exponential decay — a ping, not a ringtone.
			gain.gain.setValueAtTime(0.0001, start + offset);
			gain.gain.exponentialRampToValueAtTime(0.12, start + offset + 0.01);
			gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.14);
			oscillator.connect(gain).connect(context.destination);
			oscillator.start(start + offset);
			oscillator.stop(start + offset + 0.15);
		}
	} catch {
		// Audio is a nicety; the in-page turn indicator is the real signal.
	}
}
