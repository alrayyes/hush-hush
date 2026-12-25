<script lang="ts">
import CheckIcon from '@lucide/svelte/icons/check';
import CopyIcon from '@lucide/svelte/icons/copy';
import { onDestroy, untrack } from 'svelte';
import {
	ApiError,
	addConsumer,
	type ConsumerEntry,
	deleteConsumer,
	renameConsumer,
	setConsumerPublicKey,
} from '#lib/api.js';
import ClearableInput from '#lib/ClearableInput.svelte';
import { createCopier } from '#lib/clipboard.js';
import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { Input } from '#lib/components/ui/input/index.js';
import { Label } from '#lib/components/ui/label/index.js';
import {
	CONSUMERS_PAGE_SIZE,
	type ConsumerColumn,
	consumersHref,
	parseConsumersQuery,
	secretsOverviewHref,
	tokensHref,
	truncateKey,
} from '#lib/consumers.js';
import { countLabel } from '#lib/count.js';
import HelpButton from '#lib/help/HelpButton.svelte';
import LearnMore from '#lib/help/LearnMore.svelte';
import Pager from '#lib/Pager.svelte';
import ResultCount from '#lib/ResultCount.svelte';
import SortHeader from '#lib/SortHeader.svelte';
import { nextSort } from '#lib/table-sort.js';
import { goto, invalidate } from '$app/navigation';
import { navigating } from '$app/state';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();

// Seeded once from the load function's own current filter, then owned
// entirely by the input itself - a later navigation's fresh data.q is
// reflected by the browser's own back/forward restoring the field, not
// by re-syncing this state (same intentional one-time seed as
// audit-log/+page.svelte's `entries`).
let filterInput = $state(untrack(() => data.q));

function applyFilter() {
	void goto(consumersHref(1, filterInput.trim(), data.sort), { reset: false });
}

function clearFilter() {
	filterInput = '';
	applyFilter();
}

// A new order starts at its first page, and replaces the history entry so Back
// leaves the page rather than undoing sorts one at a time.
function sortBy(column: ConsumerColumn) {
	// Reading every consumer takes a moment, so a press counts from the filter
	// and order that are on their way, not the ones still showing.
	const to = navigating.to?.url;
	const from = to?.pathname.endsWith('/consumers')
		? parseConsumersQuery(to)
		: data;
	void goto(consumersHref(1, from.q, nextSort(from.sort, column)), {
		replace: true,
		reset: false,
	});
}

// Where a consumer's secrets link back to: this page, filter and sort.
const here = $derived(consumersHref(data.page, data.q, data.sort));

function orderOf(column: ConsumerColumn) {
	return data.sort?.column === column ? data.sort.order : undefined;
}

// Which card's copy button is showing its "Copied" state, and the timer
// that reverts it. One slot, so a newer copy replaces an older one.
let copiedConsumer: string | null = $state(null);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;

const copier = createCopier<string>((name) => (copiedConsumer = name));
onDestroy(copier.dispose);

function plural(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function apiErrorMessage(err: unknown, fallback: string): string {
	return err instanceof ApiError ? err.message : fallback;
}

let addOpen = $state(false);
let addName = $state('');
let addKey = $state('');
let addError = $state('');

function resetAddForm() {
	addName = '';
	addKey = '';
	addError = '';
}

async function submitAdd(event: SubmitEvent) {
	event.preventDefault();
	addError = '';

	try {
		await addConsumer(addName);
	} catch (err) {
		addError = apiErrorMessage(err, 'Failed to add the consumer.');

		return;
	}

	const name = addName;
	const key = addKey.trim();
	addOpen = false;
	resetAddForm();

	if (key) {
		// The consumer exists now, so a key the server refuses is retried in
		// the set-key dialog rather than by adding the name again (a 409).
		try {
			await setConsumerPublicKey(name, key);
		} catch (err) {
			openKey({ name }, key, apiErrorMessage(err, 'Failed to set the key.'));
		}
	}

	await invalidate('app:consumers');
}

let keyOpen = $state(false);
let keyName = $state('');
let keyReplacing = $state(false);
let keyInput = $state('');
let keyError = $state('');

function openKey(
	consumer: Pick<ConsumerEntry, 'name'> & { public_key?: string },
	draft = '',
	error = '',
) {
	keyName = consumer.name;
	keyReplacing = Boolean(consumer.public_key);
	keyInput = draft;
	keyError = error;
	keyOpen = true;
}

async function submitKey(event: SubmitEvent) {
	event.preventDefault();
	keyError = '';

	try {
		await setConsumerPublicKey(keyName, keyInput.trim());
		keyOpen = false;
		await invalidate('app:consumers');
	} catch (err) {
		keyError = apiErrorMessage(err, 'Failed to set the key.');
	}
}

let renameOpen = $state(false);
let renameCurrentName = $state('');
let renameInput = $state('');
let renameError = $state('');

function openRename(consumer: ConsumerEntry) {
	renameCurrentName = consumer.name;
	renameInput = consumer.name;
	renameError = '';
	renameOpen = true;
}

async function submitRename(event: SubmitEvent) {
	event.preventDefault();
	renameError = '';

	try {
		await renameConsumer(renameCurrentName, renameInput);
		renameOpen = false;
		await invalidate('app:consumers');
	} catch (err) {
		renameError = apiErrorMessage(err, 'Failed to rename the consumer.');
	}
}

let deleteOpen = $state(false);
let deleteName = $state('');
let deleteError = $state('');

function openDelete(consumer: ConsumerEntry) {
	deleteName = consumer.name;
	deleteError = '';
	deleteOpen = true;
}

async function confirmDelete() {
	deleteError = '';

	try {
		await deleteConsumer(deleteName);
		deleteOpen = false;
		await invalidate('app:consumers');
	} catch (err) {
		deleteError = apiErrorMessage(err, 'Failed to delete the consumer.');
	}
}
</script>

<svelte:head>
	<title>Consumers - hush-hush</title>
</svelte:head>

<main class="mx-auto my-8 max-w-280 px-4">
	<header class="flex flex-wrap items-center justify-between gap-2">
		<div class="flex items-center gap-2">
			<h1>Consumers</h1>
			<HelpButton />
		</div>
		<Dialog.Root
			bind:open={addOpen}
			onOpenChange={(open) => {
				if (!open) resetAddForm();
			}}
		>
			<Dialog.Trigger class={buttonVariants({ variant: 'default' })}>
				Add consumer
			</Dialog.Trigger>
			<Dialog.Content>
				<Dialog.Header>
					<Dialog.Title>Add a consumer</Dialog.Title>
					<Dialog.Description>
						Adds it to the directory before any secret references it.
					</Dialog.Description>
				</Dialog.Header>
				<form onsubmit={submitAdd}>
					<div class="space-y-4">
						<div class="space-y-1">
							<Label for="add-consumer-name">Name</Label>
							<Input id="add-consumer-name" class="w-full" bind:value={addName} required />
						</div>

						<div class="space-y-1">
							<Label for="add-consumer-key">Public key (optional)</Label>
							<Input
								id="add-consumer-key"
								class="w-full font-mono"
								bind:value={addKey}
								placeholder="age1..."
								autocomplete="off"
								spellcheck={false}
							/>
							<p class="text-sm text-text-muted">
								Secrets can't be sealed to a consumer until it has a public key.
								You can also set one later.
							</p>
						</div>

						{#if addError}
							<p role="alert" class="text-error">{addError}</p>
						{/if}
					</div>

					<Dialog.Footer class="mt-4">
						<Dialog.Close class={buttonVariants({ variant: 'outline' })}>
							Cancel
						</Dialog.Close>
						<Button type="submit">Add</Button>
					</Dialog.Footer>
				</form>
			</Dialog.Content>
		</Dialog.Root>
	</header>

	<p class="mt-0 mb-4 text-sm text-text-muted">
		Consumers are the machines and people that can read secrets.
		<LearnMore article="consumers" term="consumers" />
	</p>

	<form
		class="mb-4"
		onsubmit={(event) => {
			event.preventDefault();
			applyFilter();
		}}
	>
		<Label for="consumer-filter">Filter by name</Label>
		<ClearableInput
			id="consumer-filter"
			wrapperClass="mt-1 w-full max-w-xs"
			bind:value={filterInput}
			onchange={applyFilter}
			onclear={applyFilter}
			placeholder="Filter consumers"
			aria-describedby="consumer-filter-hint"
		/>
		<p id="consumer-filter-hint" class="mt-1 text-xs text-text-muted">
			Matches any part of the name, e.g. <code class="font-mono">homelab/</code>
		</p>
	</form>

	<ResultCount
		summary={data.q
			? countLabel(data.total, 'consumer', data.allTotal)
			: countLabel(data.total, 'consumer')}
		onclearall={data.q ? clearFilter : undefined}
	/>

	{#if data.consumers.length === 0}
		<p>No consumers match{data.q ? ` "${data.q}"` : ' yet'}.</p>
	{:else}
		<ul aria-label="Consumers" class="m-0 list-none space-y-3 p-0 md:hidden">
			{#each data.consumers as consumer (consumer.name)}
				{const tokenCount = $derived(data.tokenCounts.get(consumer.name) ?? 0)}
				<li class="space-y-2 rounded-lg border border-border bg-background p-4">
					<a
						href={secretsOverviewHref(consumer.name, here)}
						class="break-words font-mono font-semibold">{consumer.name}</a
					>
					<p class="m-0 text-sm">{plural(consumer.secret_count, 'secret')}</p>
					<p class="m-0 text-sm">
						{#if tokenCount > 0}
							<a href={tokensHref(consumer.name)}>{plural(tokenCount, 'token')}</a>
						{:else}
							{plural(tokenCount, 'token')}
						{/if}
					</p>
					{#if consumer.public_key}
						{const publicKey = $derived(consumer.public_key)}
						<div class="flex items-center justify-between gap-2">
							<code class="min-w-0 break-all font-mono text-xs">{truncateKey(publicKey)}</code>
							<Button
								variant="outline"
								class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9"
								aria-label={copiedConsumer === consumer.name
									? `Copied public key ${consumer.name}`
									: `Copy public key ${consumer.name}`}
								onclick={() => copier.copy(consumer.name, publicKey)}
							>
								{#if copiedConsumer === consumer.name}
									<CheckIcon aria-hidden="true" />
								{:else}
									<CopyIcon aria-hidden="true" />
								{/if}
								{copiedConsumer === consumer.name ? 'Copied' : 'Copy'}
							</Button>
						</div>
					{:else}
						<span class="inline-flex w-fit items-center rounded-full border border-border px-2 py-0.5 text-xs font-semibold text-text-muted">No key</span>
					{/if}
					<div class="flex flex-wrap gap-2">
						<Button variant="outline" class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9" onclick={() => openRename(consumer)}>
							Rename
						</Button>
						<Button
							variant="outline"
							class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9"
							aria-label="{consumer.public_key ? 'Replace' : 'Set'} key for {consumer.name}"
							onclick={() => openKey(consumer)}
						>
							{consumer.public_key ? 'Replace key' : 'Set key'}
						</Button>
						<Button
							variant="destructive"
							class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9"
							onclick={() => openDelete(consumer)}
						>
							Delete
						</Button>
					</div>
				</li>
			{/each}
		</ul>

		<table class="responsive-table hidden md:table">
			<thead>
				<tr>
					<SortHeader label="Consumer" order={orderOf('consumer')} onsort={() => sortBy('consumer')} />
					<SortHeader label="Secrets" order={orderOf('secrets')} onsort={() => sortBy('secrets')} />
					<SortHeader label="Tokens" order={orderOf('tokens')} onsort={() => sortBy('tokens')} />
					<th scope="col" class="px-3 py-3 xl:px-4">Public key</th>
					<th scope="col" class="px-3 py-3 xl:px-4">Actions</th>
				</tr>
			</thead>
			<tbody>
				{#each data.consumers as consumer (consumer.name)}
					{const tokenCount = $derived(data.tokenCounts.get(consumer.name) ?? 0)}
					<tr>
						<td data-label="Consumer">
							<a href={secretsOverviewHref(consumer.name, here)}>{consumer.name}</a>
						</td>
						<td data-label="Secrets">{consumer.secret_count}</td>
						<td data-label="Tokens">
							{#if tokenCount > 0}
								<a href={tokensHref(consumer.name)}>{tokenCount}</a>
							{:else}
								{tokenCount}
							{/if}
						</td>
						<!-- The card list above shows the same key and actions;
							e2e/layout-parity.ts fails if the two drift (alrayyes/hush-hush#577). -->
						<td data-label="Public key">
							{#if consumer.public_key}
								{const publicKey = $derived(consumer.public_key)}
								<div class="flex items-center gap-2">
									<code class="font-mono text-xs">{truncateKey(publicKey)}</code>
									<Button
										variant="outline"
										size="sm"
										class="min-h-11 compact:min-h-9"
										aria-label={copiedConsumer === consumer.name
											? `Copied public key ${consumer.name}`
											: `Copy public key ${consumer.name}`}
										onclick={() => copier.copy(consumer.name, publicKey)}
									>
										{#if copiedConsumer === consumer.name}
											<CheckIcon aria-hidden="true" />
										{:else}
											<CopyIcon aria-hidden="true" />
										{/if}
										{copiedConsumer === consumer.name ? 'Copied' : 'Copy'}
									</Button>
								</div>
							{:else}
								<span class="inline-flex w-fit items-center rounded-full border border-border px-2 py-0.5 text-xs font-semibold text-text-muted">No key</span>
							{/if}
						</td>
						<td data-label="Actions" class="row-actions">
							<div class="flex flex-wrap items-center justify-end gap-3 lg:flex-nowrap">
								<Button variant="outline" size="sm"
								class="min-h-11 compact:min-h-9" onclick={() => openRename(consumer)}>
									Rename
								</Button>
								<Button
									variant="outline"
									size="sm"
									class="min-h-11 compact:min-h-9"
									aria-label="{consumer.public_key ? 'Replace' : 'Set'} key for {consumer.name}"
									onclick={() => openKey(consumer)}
								>
									{consumer.public_key ? 'Replace key' : 'Set key'}
								</Button>
								<Button variant="destructive" size="sm"
								class="min-h-11 compact:min-h-9" onclick={() => openDelete(consumer)}>
									Delete
								</Button>
							</div>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}

	<Pager
		page={data.page}
		total={data.total}
		pageSize={CONSUMERS_PAGE_SIZE}
		href={(n) => consumersHref(n, data.q, data.sort)}
		label="Consumers pages"
	/>
</main>

<Dialog.Root bind:open={renameOpen}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>Rename consumer</Dialog.Title>
		</Dialog.Header>
		<form onsubmit={submitRename}>
			<div class="space-y-4">
				<div class="space-y-1">
					<Label for="rename-consumer-name">Name</Label>
					<Input id="rename-consumer-name" class="w-full" bind:value={renameInput} required />
				</div>

				{#if renameError}
					<p role="alert" class="text-error">{renameError}</p>
				{/if}
			</div>

			<Dialog.Footer class="mt-4">
				<Dialog.Close class={buttonVariants({ variant: 'outline' })}>Cancel</Dialog.Close>
				<Button type="submit">Save</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={keyOpen}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>{keyReplacing ? 'Replace' : 'Set'} public key</Dialog.Title>
			<Dialog.Description>
				The age public key for "{keyName}". Only a public key belongs here.
			</Dialog.Description>
		</Dialog.Header>
		<form onsubmit={submitKey}>
			<div class="space-y-4">
				<div class="space-y-1">
					<Label for="consumer-key-input">Public key</Label>
					<Input
						id="consumer-key-input"
						class="w-full font-mono"
						bind:value={keyInput}
						placeholder="age1..."
						autocomplete="off"
						spellcheck={false}
						required
					/>
				</div>

				{#if keyError}
					<p role="alert" class="text-error">{keyError}</p>
				{/if}
			</div>

			<Dialog.Footer class="mt-4">
				<Dialog.Close class={buttonVariants({ variant: 'outline' })}>Cancel</Dialog.Close>
				<Button type="submit">Save</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={deleteOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete "{deleteName}"?</AlertDialog.Title>
			<AlertDialog.Description>
				This removes the consumer from the directory. Secrets that still list
				it as a user aren't deleted.
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if deleteError}
			<p role="alert" class="text-error">{deleteError}</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" onclick={confirmDelete}>
				Delete
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
