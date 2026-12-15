<script lang="ts">
import { ApiError } from '#lib/api.js';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { Input } from '#lib/components/ui/input/index.js';
import { Label } from '#lib/components/ui/label/index.js';
import { formatDate } from '#lib/datetime.js';
import { extendChoice, ttlDaysToSeconds } from '#lib/tokens.js';

// Extend one token (alrayyes/hush-hush#1353), bearer or consumer: `extend` is
// the call, so the dialog is the same for both. The last day comes from the
// server's `extendable_until`; this only turns it into days and shows the
// date the server sends back.
let {
	open = $bindable(false),
	token,
	extend,
	onextended,
	oncreate,
}: {
	open: boolean;
	token: {
		id: string;
		description: string;
		expires_at: string;
		extendable_until?: string;
	};
	extend: (id: string, ttlSeconds: number) => Promise<{ expires_at: string }>;
	onextended: () => void;
	oncreate: () => void;
} = $props();

let days = $state(90);
let error = $state('');
let expired = $state(false);
let newExpiry = $state('');

const choice = $derived(extendChoice(token));
const reachesLimit = $derived(days >= choice.maxDays);
const preview = $derived(
	new Date(Date.now() + days * 86_400_000).toISOString(),
);

$effect(() => {
	if (open) {
		days = extendChoice(token).days;
		error = '';
		expired = false;
		newExpiry = '';
	}
});

async function submit(event: SubmitEvent) {
	event.preventDefault();
	error = '';

	try {
		const done = await extend(token.id, ttlDaysToSeconds(days));
		newExpiry = done.expires_at;
		onextended();
	} catch (err) {
		// A 409 is the server saying it can't be extended: it expired, was
		// revoked, or already lasts that long. Refresh the list so the row
		// stops offering Extend.
		if (err instanceof ApiError && err.status === 409) {
			expired = true;
			onextended();
		} else {
			error =
				err instanceof ApiError ? err.message : 'Failed to extend the token.';
		}
	}
}
</script>

<Dialog.Root bind:open>
	<Dialog.Content>
		{#if newExpiry}
			<Dialog.Header>
				<Dialog.Title>Token extended</Dialog.Title>
			</Dialog.Header>
			<p>New expiry: <time datetime={newExpiry}>{formatDate(newExpiry)}</time>.</p>
			<Dialog.Footer>
				<Button onclick={() => (open = false)}>Done</Button>
			</Dialog.Footer>
		{:else if expired}
			<Dialog.Header>
				<Dialog.Title>This token can't be extended</Dialog.Title>
			</Dialog.Header>
			<p>It has expired, been revoked, or already lasts that long. Make a new token instead.</p>
			<Dialog.Footer>
				<Dialog.Close class={buttonVariants({ variant: 'outline' })}>Close</Dialog.Close>
				<Button onclick={() => { open = false; oncreate(); }}>Create a new token</Button>
			</Dialog.Footer>
		{:else}
			<Dialog.Header>
				<Dialog.Title>Extend {token.description}</Dialog.Title>
			</Dialog.Header>
			<form onsubmit={submit}>
				<div class="space-y-4">
					<p class="m-0 text-sm text-text-muted">
						This secret can't last past
						{#if token.extendable_until}
							<time datetime={token.extendable_until}>{formatDate(token.extendable_until)}</time>.
						{:else}
							its limit.
						{/if}
					</p>
					<div class="space-y-1">
						<Label for="extend-days">Days from today</Label>
						<Input
							id="extend-days"
							class="w-full"
							type="number"
							min={choice.minDays}
							max={choice.maxDays}
							bind:value={days}
							required
						/>
					</div>
					<p data-testid="new-expiry" class="m-0 text-sm">
						New expiry: <time datetime={preview}>{formatDate(preview)}</time>, was
						<time datetime={token.expires_at}>{formatDate(token.expires_at)}</time>
					</p>
					{#if reachesLimit}
						<p class="m-0 text-sm font-semibold text-warning">
							That's the limit. After this, you'll need to rotate it.
						</p>
					{/if}
					<p class="m-0 text-sm text-text-muted">
						If this token may have leaked, rotate it instead. Extending also extends a stolen copy.
					</p>
					{#if error}
						<p role="alert" class="text-error">{error}</p>
					{/if}
				</div>
				<Dialog.Footer class="mt-4">
					<Dialog.Close class={buttonVariants({ variant: 'outline' })}>Cancel</Dialog.Close>
					<Button type="submit">Extend</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
