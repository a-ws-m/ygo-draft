import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		environment: 'node',
		include: ['src/**/*.{test,spec}.ts', 'worker/**/*.{test,spec}.ts'],
		exclude: ['e2e/**', '**/node_modules/**', '**/dist/**']
	}
});
