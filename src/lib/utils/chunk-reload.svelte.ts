import { version } from '$app/env';
import {
	CHUNK_RELOAD_FLAG,
	isChunkLoadError,
	shouldReloadForChunkError
} from '#lib/utils/chunk-reload.ts';

/**
 * Recover from a stale tab losing a lazy chunk. The only fix is a reload, and
 * the failure is unambiguous (a chunk 404), so we take it automatically — but
 * once only, per build (see `shouldReloadForChunkError`). Called from the root
 * layout's `onMount`, so the listeners live for the whole session.
 */
export function initChunkReloadRecovery() {
	// A reload that landed on a different build succeeded — re-arm for next time.
	if (sessionStorage.getItem(CHUNK_RELOAD_FLAG) !== version) {
		sessionStorage.removeItem(CHUNK_RELOAD_FLAG);
	}

	const recover = (message: string) => {
		if (!isChunkLoadError(message)) return;
		if (!shouldReloadForChunkError(sessionStorage.getItem(CHUNK_RELOAD_FLAG), version)) return;
		sessionStorage.setItem(CHUNK_RELOAD_FLAG, version);
		location.reload();
	};

	// A dynamic `import()` that 404s rejects its promise → `unhandledrejection`.
	// Some browsers surface the same failure as a window `error` event; cover
	// both, and let the flag collapse a duplicate report into one reload.
	window.addEventListener('unhandledrejection', (event) => {
		const reason: unknown = event.reason;
		recover(reason instanceof Error ? reason.message : String(reason));
	});
	window.addEventListener('error', (event) => recover(event.message));
}
