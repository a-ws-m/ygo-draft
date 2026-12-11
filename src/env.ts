import { defineEnvVars } from '@sveltejs/kit/env';

// @migration-task Review dynamic environment variables. They accept missing values (`undefined`), add stricter validation where a value is required.
export const variables = defineEnvVars({
	LIVE_TICKET_SECRET: { schema: (input) => input },
	BETTER_AUTH_URL: { schema: (input) => input },
	BETTER_AUTH_SECRET: { schema: (input) => input },
	TURNSTILE_SECRET_KEY: { schema: (input) => input }
});
