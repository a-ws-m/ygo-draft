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

		<h3>Information We Collect</h3>
		<p>
			When you sign in to YGO Draft, we store your email address in our database. This is used
			solely for authentication purposes and to associate your drafts with your account.
		</p>

		<h3>How We Use Your Information</h3>
		<p>
			We only use your email address for account identification. We do <strong>not:</strong>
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
				<span>Share your information with third parties</span>
			</li>
			<li class="flex items-center text-[var(--error)]">
				<span class="mr-2 flex-shrink-0 text-[var(--error)]" aria-hidden="true">
					<Icon name="x" size="16" />
				</span>
				<span>Use your data for analytics beyond basic usage metrics</span>
			</li>
		</ul>

		<h3>Data Deletion</h3>
		<p>You can delete your account and all associated data at any time by:</p>
		<ol>
			<li>Signing into the website</li>
			<li>Clicking the "Delete Account" button in the navigation bar</li>
			<li>Confirming the deletion when prompted</li>
		</ol>

		<h3>Third-Party Services</h3>
		<p>
			We use Cloudflare Turnstile for verification during anonymous login. Their privacy policy
			applies to their service and can be found
			<a
				href="https://www.cloudflare.com/privacypolicy/"
				target="_blank"
				rel="noopener noreferrer"
				class="text-[var(--primary)]"
			>
				here
			</a>.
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
