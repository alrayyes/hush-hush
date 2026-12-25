<script lang="ts">
import { onDestroy } from 'svelte';
import ActionPill from '#lib/ActionPill.svelte';
import { getObjectValue } from '#lib/api.js';
import { actorLabel, actorName } from '#lib/attribution.js';
import ConsumerList from '#lib/ConsumerList.svelte';
import { createCopier } from '#lib/clipboard.js';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import * as Table from '#lib/components/ui/table/index.js';
import {
	consumersHref,
	summariseConsumers,
	variantLabel,
} from '#lib/consumers.js';
import DeleteSecretDialog from '#lib/DeleteSecretDialog.svelte';
import { formatTimestamp } from '#lib/datetime.js';
import EditSecretDialog from '#lib/EditSecretDialog.svelte';
import HelpButton from '#lib/help/HelpButton.svelte';
import LearnMore from '#lib/help/LearnMore.svelte';
import TagDot from '#lib/TagDot.svelte';
import { goto, invalidate } from '$app/navigation';
import { page } from '$app/state';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();

// The one variant on show, unless the page is a choice or a "not found".
const secret = $derived(data.notFound || data.chooseVariant ? null : data);

type Copied = 'name' | 'sealed' | 'command';
// What was last copied, or failed to; both reset after COPIED_MS. A rejected
// write never leaves a false "Copied".
let copied = $state<Copied | null>(null);
let copyFailed = $state<Copied | null>(null);
const copier = createCopier<Copied>(
	(kind) => (copied = kind),
	(kind) => (copyFailed = kind),
);
onDestroy(copier.dispose);

const usedBy = $derived(secret?.object.used_by ?? []);
const consumerSummary = $derived(summariseConsumers(usedBy));
let consumersOpen = $state(false);

const command = $derived(
	[
		`HUSH_HUSH_SERVER=${page.url.origin} \\`,
		'HUSH_HUSH_CONSUMER_TOKEN=<token> \\',
		`hush-hush-cli get ${data.slug} --identity-command "pass show hush-hush/identity"`,
	].join('\n'),
);

let editDialog: EditSecretDialog | undefined = $state();
let deleteDialog: DeleteSecretDialog | undefined = $state();

const label = $derived(
	secret ? variantLabel(secret.object.used_by, secret.variantCount) : '',
);

// A rename leaves this address pointing at nothing, so the page follows.
async function saved(slug: string, id: string) {
	if (slug !== data.slug) {
		await goto(
			`/secrets/${encodeURIComponent(slug)}?id=${encodeURIComponent(id)}`,
			{ replace: true },
		);
		return;
	}
	await invalidate('app:objects');
	await invalidate('app:consumers');
}

async function deleted() {
	await goto('/', { replaceState: true });
}
</script>

<svelte:head>
	<title>{data.slug} - hush-hush</title>
</svelte:head>

<main class="mx-auto my-8 max-w-280 px-4">
	<a href="/" class="text-sm underline">← Secrets</a>
	<header class="mt-2 flex flex-wrap items-center justify-between gap-3">
		<div class="flex min-w-0 items-center gap-2">
			<h1 class="min-w-0 font-mono break-all">{data.slug}</h1>
			<HelpButton />
		</div>
		{#if secret}
			<div class="flex flex-wrap gap-2">
				<Button variant="outline" class="min-h-11 compact:min-h-9" onclick={() => copier.copy('name', data.slug)}>
					{copied === 'name' ? 'Copied' : 'Copy name'}
				</Button>
				<!-- The value is fetched on press, not on load: fetching it
					records a read (alrayyes/hush-hush#1408). -->
				<Button
					variant="outline"
					class="min-h-11 compact:min-h-9"
					onclick={() => copier.copyFrom('sealed', () => getObjectValue(secret.slug, secret.object.id))}
				>
					{copied === 'sealed' ? 'Copied' : 'Copy sealed value'}
				</Button>
				<Button
					variant="outline"
					class="min-h-11 compact:min-h-9"
					onclick={() => editDialog?.open(secret.object, label)}
				>
					Edit
				</Button>
			</div>
		{/if}
	</header>
	<p role="status" class="m-0 text-sm text-text-muted">
		{#if copied === 'sealed'}
			Copied the sealed value.
		{:else if copyFailed}
			Couldn’t copy.
		{/if}
	</p>

	{#if data.notFound}
		<p role="alert">Secret not found.</p>
	{:else if data.chooseVariant}
		<section class="my-6 flex flex-col gap-2" aria-labelledby="variants-heading">
			<h2 id="variants-heading">Variants</h2>
			<p>This name holds {data.variants.length} variants, each with its own value. Pick one.</p>
			<ul class="flex flex-col gap-2">
				{#each data.variants as variant (variant.id)}
					<li>
						<a
							href={`/secrets/${encodeURIComponent(data.slug)}?id=${encodeURIComponent(variant.id)}`}
							class="underline"
						>
							{variant.used_by?.length ? variant.used_by.join(', ') : 'No consumers'}
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{:else}
		{const object = $derived(data.object)}
		{#if object.description}
			<p class="my-3 break-words text-text-muted">{object.description}</p>
		{/if}

		<div role="group" aria-label="Details" class="mt-3 border-y border-border py-3">
			<dl class="m-0 flex flex-wrap gap-x-6 gap-y-3 text-sm">
				<div class="min-w-0">
					<dt class="text-xs text-text-muted">Tags</dt>
					<dd class="m-0 flex flex-wrap gap-1">
						{#each object.tags as tag (tag)}
							<span class="inline-flex max-w-full items-center gap-1 break-all rounded-full border border-border px-2 py-0.5 text-xs"><TagDot {tag} />{tag}</span>
						{:else}
							None
						{/each}
					</dd>
				</div>
				<div class="min-w-0">
					<dt class="text-xs text-text-muted">Sealed for</dt>
					<dd class="m-0 flex flex-wrap items-center gap-x-2">
						{#each consumerSummary.shown as consumer (consumer)}
							<a href={consumersHref(1, consumer)} class="break-all underline">{consumer}</a>
						{:else}
							No consumers
						{/each}
						{#if consumerSummary.more > 0}
							<Button
								variant="outline"
								size="sm"
								class="min-h-11 compact:min-h-9"
								aria-label="+{consumerSummary.more} more: show all {usedBy.length} consumers"
								onclick={() => (consumersOpen = true)}
							>
								+{consumerSummary.more} more
							</Button>
						{/if}
					</dd>
				</div>
				{#if object.created_at}
					<div>
						<dt class="text-xs text-text-muted">Created</dt>
						<dd class="m-0">
							<time datetime={object.created_at} title={object.created_at}>{formatTimestamp(object.created_at)}</time>
							{#if object.created_by}
								by <span class="break-all">{actorName(object.created_by)}</span>
							{/if}
						</dd>
					</div>
				{/if}
				{#if object.updated_at}
					<div>
						<dt class="text-xs text-text-muted">Updated</dt>
						<dd class="m-0">
							<time datetime={object.updated_at} title={object.updated_at}>{formatTimestamp(object.updated_at)}</time>
							{#if object.updated_by}
								by <span class="break-all">{actorName(object.updated_by)}</span>
							{/if}
						</dd>
					</div>
				{/if}
			</dl>
			<p class="mt-3 mb-0 text-sm text-text-muted">
				The value is stored sealed.
				<LearnMore article="sealed-values" term="sealed values" />
			</p>
		</div>

		<section class="my-6 flex flex-col gap-2" aria-labelledby="cli-heading">
			<h2 id="cli-heading">Fetch it with the CLI</h2>
			<div role="group" aria-label="Fetch it with the CLI" class="flex flex-col gap-2">
				<pre class="rounded-md border border-border p-3 font-mono text-xs break-words whitespace-pre-wrap">{command}</pre>
				<div>
					<Button variant="outline" class="min-h-11 compact:min-h-9" onclick={() => copier.copy('command', command)}>
						{copied === 'command' ? 'Copied' : 'Copy command'}
					</Button>
				</div>
			</div>
		</section>

		<section class="my-6 flex flex-col gap-2" aria-labelledby="activity-heading">
			<h2 id="activity-heading">Recent activity</h2>
			{#if data.events.length === 0}
				<p>No activity recorded.</p>
			{:else}
				<ul aria-label="Recent activity" class="m-0 flex list-none flex-col gap-2 p-0 md:hidden">
					{#each data.events as entry (entry.id)}
						<li class="flex flex-col gap-1 rounded-md border border-border-subtle p-3">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<time class="text-sm" datetime={entry.timestamp} title={entry.timestamp}>{formatTimestamp(entry.timestamp)}</time>
								<ActionPill action={entry.action} />
							</div>
							<span class="text-sm break-all text-text-muted">Actor {actorLabel(entry)}</span>
						</li>
					{/each}
				</ul>
				<Table.Root aria-labelledby="activity-heading" class="hidden md:table">
					<Table.Header>
						<Table.Row>
							<Table.Head scope="col">When</Table.Head>
							<Table.Head scope="col">Action</Table.Head>
							<Table.Head scope="col">Actor</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each data.events as entry (entry.id)}
							<Table.Row>
								<Table.Cell class="whitespace-normal">
									<time datetime={entry.timestamp} title={entry.timestamp}>{formatTimestamp(entry.timestamp)}</time>
								</Table.Cell>
								<Table.Cell><ActionPill action={entry.action} /></Table.Cell>
								<Table.Cell class="break-all whitespace-normal">{actorLabel(entry)}</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			{/if}
		</section>

		<section
			class="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6"
			aria-labelledby="delete-heading"
		>
			<div class="min-w-0">
				<h2 id="delete-heading">Delete this secret</h2>
				<p class="m-0 text-sm text-text-muted">
					Anything that reads it stops working. You can’t undo this.
				</p>
			</div>
			<Button
				variant="ghost"
				class="min-h-11 compact:min-h-9 bg-error/10 text-error hover:bg-error/20 hover:text-error"
				onclick={() => deleteDialog?.open(object, label)}
			>
				Delete…
			</Button>
		</section>
	{/if}
</main>

{#if secret}
	<Dialog.Root bind:open={consumersOpen}>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title>Consumers of {data.slug}</Dialog.Title>
				<Dialog.Description>
					{usedBy.length} consumers{label ? `. ${label}` : ''}
				</Dialog.Description>
			</Dialog.Header>
			<ConsumerList consumers={usedBy} id="all-consumers" />
			<Dialog.Footer>
				<Dialog.Close class={buttonVariants({ variant: 'outline' })}>Close</Dialog.Close>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>

	<EditSecretDialog
		bind:this={editDialog}
		ownerPublicKey={secret.ownerPublicKey}
		onsaved={saved}
	/>
	<DeleteSecretDialog bind:this={deleteDialog} ondeleted={deleted} />
{/if}
