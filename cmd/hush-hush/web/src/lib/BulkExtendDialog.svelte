<script lang="ts">
import { untrack } from 'svelte';
import { ApiError } from '#lib/api.js';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import { Checkbox } from '#lib/components/ui/checkbox/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { Input } from '#lib/components/ui/input/index.js';
import { Label } from '#lib/components/ui/label/index.js';
import { formatDate } from '#lib/datetime.js';
import { TTL_DAYS, ttlDaysToSeconds } from '#lib/tokens.js';

// Extend several expiring consumer tokens together (alrayyes/hush-hush#1354).
// One request goes out per token, to the same endpoint the single dialog
// uses, so the server decides each limit. The dialog only turns the days it
// is given into seconds and shows the date each reply carries.
type Row = {
	id: string;
	description: string;
	consumer: string;
	expires_at: string;
	extendable_until?: string;
};
type Failure = { message: string; retryable: boolean };

let {
	open = $bindable(false),
	tokens,
	atLimit,
	extend,
	onextended,
}: {
	open: boolean;
	tokens: Row[];
	atLimit: { id: string; description: string }[];
	extend: (id: string, ttlSeconds: number) => Promise<{ expires_at: string }>;
	onextended: () => void;
} = $props();

let days = $state(90);
let picked = $state<Record<string, boolean>>({});
let done = $state<Record<string, string>>({});
let failed = $state<Record<string, Failure>>({});
let total = $state(0);
let busy = $state(false);

// The rows are copied when the dialog opens. The refresh after a request
// replaces `tokens`, and the extended ones leave it, so reading it live would
// reset the results screen and shrink the list under the reader.
let rows = $state<Row[]>([]);
let primary = $state<HTMLElement | null>(null);

$effect(() => {
	if (open) {
		untrack(() => {
			rows = tokens;
			picked = Object.fromEntries(tokens.map((token) => [token.id, true]));
		});
		days = 90;
		done = {};
		failed = {};
		total = 0;
	}
});

const results = $derived(total > 0);
const failures = $derived(rows.filter((token) => failed[token.id]));
const retryable = $derived(
	failures.filter((token) => failed[token.id]?.retryable),
);
const retryChosen = $derived(
	retryable.filter((token) => picked[token.id] ?? true),
);
const chosen = $derived(
	rows.filter((token) => (picked[token.id] ?? true) && !done[token.id]),
);

// The date a token would reach, held to its last day when it has one. This is
// the server's `extendable_until`, not a rule of the browser's.
function preview(token: Row): { date: string; limit: boolean } {
	const wanted = Date.now() + days * 86_400_000;
	const last = token.extendable_until
		? new Date(token.extendable_until).getTime()
		: Number.POSITIVE_INFINITY;

	return last < wanted
		? { date: token.extendable_until as string, limit: true }
		: { date: new Date(wanted).toISOString(), limit: false };
}

async function run(list: Row[]) {
	busy = true;
	const seconds = ttlDaysToSeconds(days);
	const settled = await Promise.allSettled(
		list.map((token) => extend(token.id, seconds)),
	);

	settled.forEach((outcome, index) => {
		const id = list[index].id;
		if (outcome.status === 'fulfilled') {
			done[id] = outcome.value.expires_at;
			delete failed[id];

			return;
		}
		const err = outcome.reason;
		// A 409 is the server saying this one can't be extended any more: it
		// was revoked, expired, or already lasts that long.
		failed[id] =
			err instanceof ApiError && err.status === 409
				? { message: "It can't be extended any more.", retryable: false }
				: {
						message:
							err instanceof ApiError ? err.message : 'Failed to extend it.',
						retryable: true,
					};
	});
	busy = false;
	onextended();
}

async function submit(event: SubmitEvent) {
	event.preventDefault();
	// Set after the replies: the results view reads `total`, and it must not
	// claim success while requests are still in flight.
	const list = chosen;
	await run(list);
	total = list.length;
}

async function retry() {
	await run(retryChosen);
}

const limitNote = $derived(
	atLimit.length === 1
		? `${atLimit[0].description} is at its limit and can't be extended. Rotate it instead.`
		: `${atLimit.map((token) => token.description).join(', ')} are at their limit and can't be extended. Rotate them instead.`,
);
// Focus follows the view: the button that was pressed is gone once the
// results replace the form.
$effect(() => {
	if (results) primary?.focus();
});
const word = (n: number) => `${String(n)} token${n === 1 ? '' : 's'}`;
</script>

<Dialog.Root bind:open>
	<Dialog.Content>
		{#if results && failures.length === 0}
			<Dialog.Header>
				<Dialog.Title>{word(total)} extended</Dialog.Title>
			</Dialog.Header>
			<Dialog.Footer>
				<Button bind:ref={primary} onclick={() => (open = false)}>Done</Button>
			</Dialog.Footer>
		{:else if results}
			<Dialog.Header>
				<Dialog.Title>{failures.length} of {word(total)} weren't extended</Dialog.Title>
			</Dialog.Header>
			<p class="m-0 text-sm">
				{#if total - failures.length === 1}The other one was extended.{:else}The others were extended.{/if}
			</p>
			<ul class="m-0 max-h-64 list-none space-y-2 overflow-y-auto p-0" aria-label="Tokens not extended">
				{#each failures as token (token.id)}
					<li class="relative flex min-h-11 items-start gap-2">
						{#if failed[token.id].retryable}
							<Checkbox
								id={`bulk-${token.id}`}
								bind:checked={() => picked[token.id] ?? true, (v) => (picked[token.id] = v)}
								aria-describedby={`bulk-${token.id}-msg`}
								disabled={busy}
							/>
						{/if}
						<div class="min-w-0">
							{#if failed[token.id].retryable}
								<Label class="after:absolute after:inset-0" for={`bulk-${token.id}`}>{token.description}</Label>
							{:else}
								<span class="text-sm font-medium">{token.description}</span>
							{/if}
							<p id={`bulk-${token.id}-msg`} class="m-0 text-sm text-error">
								<span aria-hidden="true">✕</span> <span>{failed[token.id].message}</span>
							</p>
						</div>
					</li>
				{/each}
			</ul>
			<Dialog.Footer>
				<Dialog.Close bind:ref={primary} class={buttonVariants({ variant: 'outline' })}>Close</Dialog.Close>
				{#if retryable.length > 0}
					<Button disabled={busy || retryChosen.length === 0} onclick={retry}>Try {word(retryChosen.length)} again</Button>
				{/if}
			</Dialog.Footer>
		{:else}
			<Dialog.Header>
				<Dialog.Title>Extend expiring tokens</Dialog.Title>
			</Dialog.Header>
			<form onsubmit={submit}>
				<div class="space-y-4">
					<div class="space-y-1">
						<Label for="bulk-extend-days">Days from today</Label>
						<Input
							id="bulk-extend-days"
							class="w-full"
							type="number"
							min={1}
							max={TTL_DAYS.max}
							bind:value={days}
							required
						/>
					</div>
					<ul class="m-0 max-h-64 list-none space-y-2 overflow-y-auto p-0" aria-label="Tokens to extend">
						{#each rows as token (token.id)}
							{const next = $derived(preview(token))}
							<li class="relative flex min-h-11 items-start gap-2">
								<Checkbox
									id={`bulk-${token.id}`}
									bind:checked={() => picked[token.id] ?? true, (v) => (picked[token.id] = v)}
									aria-describedby={`bulk-${token.id}-dates`}
								/>
								<div class="min-w-0">
									<Label class="after:absolute after:inset-0" for={`bulk-${token.id}`}>{token.description}</Label>
									<span id={`bulk-${token.id}-dates`} class="block text-sm font-normal text-text-muted">
										{token.consumer}: <time datetime={token.expires_at}>{formatDate(token.expires_at)}</time>
										to <time datetime={next.date}>{formatDate(next.date)}</time>{next.limit ? ' (its limit)' : ''}
									</span>
								</div>
							</li>
						{/each}
					</ul>
					{#if atLimit.length > 0}
						<p class="m-0 text-sm font-semibold text-warning">
							{limitNote}
						</p>
					{/if}
					<p class="m-0 text-sm text-text-muted">
						If one of these may have leaked, rotate it instead. Extending also extends a stolen copy.
					</p>
				</div>
				<Dialog.Footer class="mt-4">
					<Dialog.Close class={buttonVariants({ variant: 'outline' })}>Cancel</Dialog.Close>
					<Button type="submit" disabled={chosen.length === 0 || busy}>
						Extend {word(chosen.length)}
					</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
