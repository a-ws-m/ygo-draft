/**
 * Ambient type for the adapter-generated SvelteKit worker.
 *
 * `@sveltejs/adapter-cloudflare` writes its bundle to `.svelte-kit/cloudflare/_worker.js`
 * (a gitignored build artifact) exposing only a `fetch` handler. The wrapper
 * `worker/index.ts` imports it through the `@sveltekit-worker` alias declared in
 * `wrangler.jsonc`; this declaration (under `src/`, which tsconfig includes) keeps
 * TypeScript happy before the bundle exists, so a clean checkout passes
 * `pnpm check` without a prior `pnpm build`.
 */
declare module '@sveltekit-worker' {
	const worker: {
		fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response>;
	};
	export default worker;
}
