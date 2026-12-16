<script lang="ts">
import { onMount } from 'svelte';
import { getRecoveryStatus } from '#lib/api.js';
import { replaceRecoveryPhrase } from '#lib/auth.js';
import CopyableValue from '#lib/CopyableValue.svelte';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { formatDate } from '#lib/datetime.js';

let status = $state<{
	hasIdentity: boolean;
	createdAt?: string;
	lastRecoveryAt?: string;
}>();
let replacing = $state(false);
let open = $state(false);
let pending = $state(false);
let error = $state('');
let phrase = $state('');
let saved = $state(false);

onMount(async () => {
	try {
		status = await getRecoveryStatus();
	} catch {
		status = undefined;
	}
});

async function create() {
	pending = true;
	// Read before the call: the refresh afterwards reports an identity either way.
	replacing = Boolean(status?.hasIdentity);
	error = '';
	try {
		phrase = await replaceRecoveryPhrase();
	} catch (err) {
		error = err instanceof Error ? err.message : 'Failed to make a new phrase.';
	} finally {
		pending = false;
	}
	if (phrase) {
		// The phrase is already replaced, so a failed refresh only leaves the
		// date stale. It must not read as a failed replacement.
		status = await getRecoveryStatus().catch(() => status);
	}
}

// Once the phrase is shown, the only way out is Done after the box is ticked:
// the server already holds the new one, and this screen is the only copy.
function hold(event: Event) {
	if (pending || (phrase && !saved)) {
		event.preventDefault();
	}
}

function finish() {
	open = false;
	phrase = '';
	saved = false;
	error = '';
}
</script>

{#if status}
	<section class="mb-6 space-y-2" aria-labelledby="recovery-heading">
		<h2 id="recovery-heading" class="m-0 text-lg font-semibold">Recovery phrase</h2>
		<p class="m-0 text-sm text-text-muted">
			{#if status.hasIdentity}
				{status.createdAt ? `Made on ${formatDate(status.createdAt)}.` : 'Made before the date was kept.'}
			{:else}
				Not set up.
			{/if}
		</p>
		{#if status.lastRecoveryAt}
			<p class="m-0 text-sm text-warning">
				A recovery phrase was used to sign in on {formatDate(status.lastRecoveryAt)}. If that wasn't
				you, create a new phrase and check your passkeys.
			</p>
		{/if}
		<Dialog.Root bind:open>
			<Dialog.Trigger class={buttonVariants({ variant: 'outline' }) + ' min-h-11 compact:min-h-9'}>
				{status.hasIdentity ? 'Create a new phrase' : 'Create a recovery phrase'}
			</Dialog.Trigger>
			<Dialog.Content onEscapeKeydown={hold} showCloseButton={!phrase && !pending} onInteractOutside={hold}>
				<Dialog.Header>
					<Dialog.Title>{status.hasIdentity ? 'New recovery phrase' : 'Recovery phrase'}</Dialog.Title>
				</Dialog.Header>
				<div class="space-y-4">
					{#if phrase}
						<p class="m-0 text-sm text-text-muted">
							Write these words down. They are shown once.{replacing ? ' Your old phrase no longer works.' : ''}
						</p>
						<CopyableValue value={phrase} label="New recovery phrase words" noun="phrase" />
						<label class="flex min-h-11 items-center gap-2 text-sm">
							<input type="checkbox" bind:checked={saved} />
							I've saved this phrase somewhere safe
						</label>
						<Button class="min-h-11 compact:min-h-9" disabled={!saved} onclick={finish}>Done</Button>
					{:else}
						<p class="m-0 text-sm text-text-muted">
							You'll tap a passkey to confirm it's you. {status.hasIdentity ? 'Your old phrase stops working as soon as you confirm.' : 'It also sets up your encryption key.'}
						</p>
						{#if error}
							<p role="alert" class="text-error">{error}</p>
						{/if}
						<Button class="min-h-11 compact:min-h-9" disabled={pending} onclick={create}>Confirm with passkey</Button>
					{/if}
				</div>
			</Dialog.Content>
		</Dialog.Root>
	</section>
{/if}
