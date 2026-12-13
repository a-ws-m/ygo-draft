<script lang="ts">
	import Modal from '#lib/ui/Modal.svelte';
	import Icon from '#lib/components/Icon.svelte';

	// Define the onClose prop
	let { onClose }: { onClose: () => void } = $props();

	// Mounted only while the parent shows the policy; the Modal closes itself
	// (Escape / backdrop / close) and notifies the parent, whose `onClose` toggles.
	let open = $state(true);
</script>

<Modal
	bind:open
	onclose={onClose}
	title="Privacy Policy"
	size="lg"
	class="max-h-[90vh] overflow-y-auto"
>
	<div
		class="prose prose-sm prose-headings:font-display prose-headings:text-on-surface prose-p:text-on-surface-variant prose-li:text-on-surface-variant prose-strong:text-on-surface prose-a:text-[var(--primary)] max-w-none"
	>
		<p>
			Your privacy is important to us. This policy outlines what information we collect and how we
			use it.
		</p>

		<p>The service is not directed at children under 13.</p>

		<h3>Information We Collect</h3>
		<p>
			For a permanent account we store your email address (used for sign-in and verification), a
			display name you choose, and optionally a card image and crop used as your avatar. Every visit
			gets a session record containing the IP address and browser user-agent used to create that
			session, for security. Drafts you create or join link to your account by a random id.
		</p>
		<p>
			If you sign in with GitHub or Discord, that provider shares your email address (and your
			display name and avatar) with us, and we store the OAuth connection — including a token for it
			— on your account so the sign-in link persists. We keep our own generated display name rather
			than the provider's; you can change it in the profile editor.
		</p>
		<p>
			We set one essential session cookie to keep you signed in. Your theme preference is stored in
			your browser, and in-progress draft settings are kept in your browser tab.
		</p>

		<h3>How We Use Your Information</h3>
		<p>
			We use this information only to run the service: signing you in, verifying your account,
			sending account email, keeping sessions secure, and showing your drafts, cubes and friends. We
			do <strong>not:</strong>
		</p>
		<ul class="list-none space-y-2 pl-0">
			<li class="flex items-center text-[var(--error)]">
				<span class="mr-2 flex-shrink-0 text-[var(--error)]" aria-hidden="true">
					<Icon name="x" size="16" />
				</span>
				<span>Send marketing emails</span>
			</li>
			<li class="flex items-center text-[var(--error)]">
				<span class="mr-2 flex-shrink-0 text-[var(--error)]" aria-hidden="true">
					<Icon name="x" size="16" />
				</span>
				<span>Use your data for analytics beyond basic usage metrics</span>
			</li>
		</ul>
		<p>
			We do not sell your data, run advertising or tracking, or share it beyond the providers that
			run this site: Cloudflare hosts the application, provides the Turnstile bot-check, stores the
			card images and sends our emails. If you sign in with GitHub or Discord, you share limited
			account data with them — your email address, display name and avatar — to complete the
			sign-in. Other players can see your display name, whether you are online, and any cube you
			publish.
		</p>

		<h3>Data Deletion</h3>
		<p>You can delete your account at any time by:</p>
		<ol>
			<li>Signing into the website</li>
			<li>Clicking "Delete account" on your profile page (/my)</li>
			<li>Confirming the deletion when prompted</li>
		</ol>
		<p>
			We delete your account, email, name and session data. Anything you published stays visible but
			anonymously: we remove your name from those cubes, so no author name is shown.
		</p>

		<h3>Retention</h3>
		<p>
			Drafts and their card lists are deleted 90 days after they are created. A finished draft's
			live room keeps a snapshot for about a week. Anonymous accounts that have been idle for more
			than 30 days and are not part of any draft are removed in a weekly sweep. Accounts with an
			email address are kept until you delete them.
		</p>

		<h3>Your content</h3>
		<p>
			Cubes you publish are public and stay visible under the author name you published them with.
			You keep the rights to what you write; report anything abusive or infringing via the project's
			GitHub issues and we will remove it.
		</p>

		<h3>Third-Party Services</h3>
		<p>
			We use Cloudflare Turnstile for verification during anonymous sign-in and account sign-up.
			Their privacy policy applies to their service and can be found
			<a
				href="https://www.cloudflare.com/privacypolicy/"
				target="_blank"
				rel="noopener noreferrer"
				class="text-[var(--primary)]"
			>
				here
			</a>.
		</p>

		<p>
			Card data and card images are provided by YGOProDeck. This project is an unofficial fan tool
			and is not affiliated with Konami or Shueisha.
		</p>

		<h3>Changes to This Policy</h3>
		<p>
			We may update this privacy policy from time to time. Any changes will be posted on this page.
		</p>

		<h3>Contact</h3>
		<p>
			If you have any questions about our privacy practices, please open an issue on our
			<a
				href="https://github.com/a-ws-m/ygo-draft/issues"
				target="_blank"
				rel="noopener noreferrer"
				class="text-[var(--primary)]"
			>
				GitHub repository
			</a>.
		</p>
	</div>
</Modal>
