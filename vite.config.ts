import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			preprocess: vitePreprocess(),
			// Fixed origin (the site is also reachable on workers.dev): used for
			// canonical/CSRF/prerender URL resolution instead of the request host.
			paths: { origin: 'https://ygo.moriarty-media.uk' },
			adapter: adapter({ config: 'wrangler.adapter.jsonc', fallback: 'spa' })
		})
	]
});
