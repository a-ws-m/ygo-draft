import { env } from 'cloudflare:workers';

export interface OutboundEmail {
	to: string;
	subject: string;
	/** Plain-text body — always sent, the API requires it. */
	text: string;
	/** Optional; a minimal inline-styled wrapper around `text` is used when omitted. */
	html?: string;
}

const DEFAULT_FROM = 'noreply@ygo.moriarty-media.uk';

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

/** Minimal, inline-styled HTML — just the plain-text body rendered as paragraphs. */
function toHtml(text: string): string {
	const paragraphs = text
		.split(/\n{2,}/)
		.map(
			(paragraph) =>
				`<p style="margin:0 0 16px">${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`
		)
		.join('');
	return `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#111">${paragraphs}</div>`;
}

/**
 * Send one transactional email and never throw: a failed email must not break the
 * action that triggered it. The `EMAIL` binding is the Cloudflare `send_email`
 * binding from `wrangler.jsonc`, read from the `cloudflare:workers` module (the
 * same rule `db/index.ts` follows — bindings are per-request, never module scope).
 *
 * Without the binding (`.dev.vars`-only dev, tests, or a build) the message body —
 * including any verification URL — is logged so a developer can complete the flow
 * by hand. `wrangler dev` with the binding writes mail to a temp file unless
 * `remote: true` is set (which is deliberately omitted, as that would send real mail).
 */
export async function sendEmail({ to, subject, text, html }: OutboundEmail): Promise<void> {
	const binding = env.EMAIL;
	if (!binding) {
		console.info(`[email] no EMAIL binding — skipping "${subject}" to ${to}\n${text}`);
		return;
	}

	try {
		await binding.send({
			from: env.EMAIL_FROM || DEFAULT_FROM,
			to,
			subject,
			text,
			html: html ?? toHtml(text)
		});
	} catch (error) {
		console.error(`[email] failed to send "${subject}" to ${to}`, error);
	}
}
