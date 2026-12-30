<script lang="ts">
import { onMount } from 'svelte';
import { getRecoveryStatus } from '#lib/api.js';
import { replaceRecoveryPhrase } from '#lib/auth.js';
import CopyableValue from '#lib/CopyableValue.svelte';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import ExactTime from '#lib/ExactTime.svelte';
import LearnMore from '#lib/help/LearnMore.svelte';

let { onchange }: { onchange?: () => void } = $props();

let status = $state<{
	hasIdentity: boolean;
	createdAt?: string;
	lastRecoveryAt?: string;
}>();
let failed = $state(false);
let replacing = $state(false);
let open = $state(false);
let pending = $state(false);
let error = $state('');
let phrase = $state('');
let saved = $state(false);

// A phrase with no date was made before phrases could sign anyone in, and
// can't (ADR 44, "A phrase has a date").
const works = $derived(Boolean(status?.hasIdentity && status.createdAt));

async function read() {
	failed = false;
	try {
		status = await getRecoveryStatus();
		onchange?.();
	} catch {
		failed = true;
	}
}
onMount(read);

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
		onchange?.();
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

<section
	aria-labelledby="recovery-heading"
	class="my-4 rounded-lg border border-border p-4 text-sm"
>
	<div class="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
		<div class="min-w-0 space-y-1">
			<h2 id="recovery-heading" class="m-0 text-base font-semibold">Recovery phrase</h2>
			{#if failed}
				<p class="m-0">Couldn't check your recovery phrase.</p>
			{:else if !status}
				<p class="m-0 text-text-muted">Checking…</p>
			{:else if works}
				<p class="m-0 text-text-muted">
					Signs you in if you lose every passkey.
					<LearnMore article="recovery-phrase" term="the recovery phrase" />
				</p>
			{:else}
				<p class="m-0 text-warning">
					{status.hasIdentity ? "Your phrase is an older kind that can't sign you in." : 'Not set up.'}
				</p>
				<p class="m-0 text-text-muted">
					Without a working one, losing every passkey locks you out.
					<LearnMore article="recovery-phrase" term="the recovery phrase" />
				</p>
			{/if}
		</div>
		{#if failed}
			<Button variant="outline" class="min-h-11 compact:min-h-9 shrink-0" onclick={read}>Try again</Button>
		{:else if status}
			<div class="flex shrink-0 flex-col gap-4 md:flex-row md:items-center md:gap-6">
				{#if works}
					<dl class="m-0 flex items-baseline gap-3">
						<dt class="text-text-muted">Created</dt>
						<dd class="m-0">
							<ExactTime iso={status.createdAt ?? ''} />
						</dd>
					</dl>
				{/if}
				<Dialog.Root bind:open>
					<Dialog.Trigger class={buttonVariants({ variant: 'outline' }) + ' min-h-11 compact:min-h-9 shrink-0'}>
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
			</div>
		{/if}
	</div>
	{#if status?.lastRecoveryAt}
		<div class="mt-4 border-t border-border pt-3 text-warning">
			<p class="m-0">
				A recovery phrase was used to sign in. If that wasn't you, create a new phrase and check
				your passkeys.
			</p>
			<!-- On its own line, so opening the exact time splits no sentence. -->
			<p class="m-0">Used <ExactTime iso={status.lastRecoveryAt} as="date" /></p>
		</div>
	{/if}
</section>
