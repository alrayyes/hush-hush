<script lang="ts">
import CheckIcon from '@lucide/svelte/icons/check';
import CopyIcon from '@lucide/svelte/icons/copy';
import { onDestroy, tick, untrack } from 'svelte';
import {
	ApiError,
	type ConsumerEntry,
	createObject,
	getObjectValue,
	type ObjectMetadata,
} from '#lib/api.js';
import { TAGS_MAX_ITEMS } from '#lib/api-limits.js';
import { actorName } from '#lib/attribution.js';
import ClearableInput from '#lib/ClearableInput.svelte';
import ConsumerCombobox from '#lib/ConsumerCombobox.svelte';
import ConsumerList from '#lib/ConsumerList.svelte';
import ConsumerSummary from '#lib/ConsumerSummary.svelte';
import { createCopier } from '#lib/clipboard.js';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import { Checkbox } from '#lib/components/ui/checkbox/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { Input } from '#lib/components/ui/input/index.js';
import { Label } from '#lib/components/ui/label/index.js';
import { Textarea } from '#lib/components/ui/textarea/index.js';
import { variantLabel } from '#lib/consumers.js';
import { countLabel } from '#lib/count.js';
import { formatTimestamp } from '#lib/datetime.js';
import EditSecretDialog from '#lib/EditSecretDialog.svelte';
import HelpButton from '#lib/help/HelpButton.svelte';
import {
	hasActiveFilters,
	matchesFilters,
	type Narrowing,
	OBJECT_COLUMNS,
	OBJECT_SORT_VALUES,
	type ObjectColumn,
	type ObjectFilters,
	objectFiltersToSearch,
	parseNarrowing,
	parseObjectFilters,
	parsePage,
} from '#lib/object-filters.js';
import Pager from '#lib/Pager.svelte';
import { slicePage } from '#lib/pageMath.js';
import { parsePageSize, SECRETS_SIZES } from '#lib/pageSize.js';
import ResultCount from '#lib/ResultCount.svelte';
import SortHeader from '#lib/SortHeader.svelte';
import { resolveRecipients, sealValue } from '#lib/sealing.js';
import TagDot from '#lib/TagDot.svelte';
import { nextSort, parseSort, type Sort, sortRows } from '#lib/table-sort.js';
import { filterByTag, parseTags, tagCounts, validateTags } from '#lib/tags.js';
import { normalizeValue, valueFieldAttributes } from '#lib/value-field.js';
import { goto, invalidate } from '$app/navigation';
import { navigating, page } from '$app/state';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();

function apiErrorMessage(err: unknown, fallback: string): string {
	return err instanceof ApiError ? err.message : fallback;
}

// Writable: they take what the reader does at once, and follow the address
// whenever it changes.
let query = $derived(parseNarrowing(page.url.searchParams).query);
let selectedTag = $derived(parseNarrowing(page.url.searchParams).tag);
// A pressed pill is ticked and outlined, not filled like New secret (#1248).
const pillClass =
	'min-h-11 compact:min-h-9 rounded-full aria-pressed:border-accent aria-pressed:bg-border-subtle';
const tagPills = $derived(tagCounts(data.objects));
// A delete or retag can remove the last object carrying the selected tag;
// fall back to "All" rather than keep filtering on a pill that's gone.
const activeTag = $derived(
	selectedTag !== null && tagPills.some((p) => p.tag === selectedTag)
		? selectedTag
		: null,
);
const searchedObjects = $derived.by(() => {
	const needle = query.trim().toLowerCase();
	if (needle === '') return data.objects;
	return data.objects.filter(
		(o) =>
			o.slug.toLowerCase().includes(needle) ||
			(o.description ?? '').toLowerCase().includes(needle),
	);
});
const filteredObjects = $derived(
	filterByTag(searchedObjects, activeTag).filter((o) =>
		matchesFilters(o, data.filters),
	),
);

// The Secrets table pages over the list the page has already
// loaded (the creator and date filters run here, so the total is exact). The
// page lives in the URL, beside the filters, and is read from it rather than
// from the load function so a page change doesn't fetch the list again.
// The rows per page is the reader's choice (20, 50 or 100), kept in ?size=.
const pageSize = $derived(parsePageSize(page.url.searchParams, SECRETS_SIZES));
const currentPage = $derived(parsePage(page.url.searchParams));
// The sort lives in the URL too. It orders the whole filtered list before the
// page is cut from it.
const sort = $derived(parseSort(page.url.searchParams, OBJECT_COLUMNS));
const pagedObjects = $derived(
	slicePage(
		sortRows(filteredObjects, sort, OBJECT_SORT_VALUES),
		currentPage,
		pageSize,
	),
);

function orderOf(column: ObjectColumn) {
	return sort?.column === column ? sort.order : undefined;
}

// searchFor is the page's address for these filters, keeping the order the
// reader chose unless a new one is given.
function searchFor(
	filters: ObjectFilters,
	n: number,
	size: number,
	order: Sort<ObjectColumn> | undefined = sort,
	narrowing: Narrowing = { query, tag: selectedTag },
): string {
	return `/${objectFiltersToSearch(filters, n, size, order, narrowing)}`;
}

// current is what the next address starts from: the one still loading, if it's
// this page's, or what's on screen.
function current() {
	const to = navigating.to?.url;
	const pending =
		to?.pathname === page.url.pathname ? to.searchParams : undefined;

	return {
		filters: pending ? parseObjectFilters(pending) : data.filters,
		size: pending ? parsePageSize(pending, SECRETS_SIZES) : pageSize,
		sort: pending ? parseSort(pending, OBJECT_COLUMNS) : sort,
		narrowing: pending ? parseNarrowing(pending) : { query, tag: selectedTag },
	};
}

// A new order starts at its first page, and replaces the history entry.
function sortBy(column: ObjectColumn) {
	const from = current();
	const href = searchFor(
		from.filters,
		1,
		from.size,
		nextSort(from.sort, column),
		from.narrowing,
	);
	void goto(href, { replace: true, reset: false });
}

function pageHref(n: number): string {
	return searchFor(data.filters, n, pageSize);
}

// A new text or tag filter starts at page 1, so the reader never lands on a
// page that no longer exists.
function narrow(change: Partial<Narrowing>) {
	const from = current();
	const next = { ...from.narrowing, ...change };
	query = next.query;
	selectedTag = next.tag;
	const href = searchFor(from.filters, 1, from.size, from.sort, next);
	void goto(href, { replace: true, reset: false });
}

// The filter form. Each change is written to the URL at once, which reads the
// list again; the URL, not this state, is what survives a reload.
let filterUsedBy: string[] = $derived([...data.filters.usedBy]);
let filterCreatedBy = $derived(data.filters.createdBy ?? '');
let filterCreatedSince = $derived(data.filters.createdSince ?? '');
let filterUpdatedSince = $derived(data.filters.updatedSince ?? '');
const creators = $derived(
	[
		...new Set([
			...data.objects.flatMap((o) =>
				o.created_by ? [actorName(o.created_by)] : [],
			),
			...(data.filters.createdBy ? [data.filters.createdBy] : []),
		]),
	].sort(),
);
const filtersActive = $derived(hasActiveFilters(data.filters));

// Opened from the Consumers page: the heading names the consumer and links back
// (alrayyes/hush-hush#1256).
const viewing = $derived(
	data.filters.from ? data.filters.usedBy[0] : undefined,
);

// The Filters panel starts open on an address that filters, except a consumer's
// view, and after that only its button moves it: a filter changed inside it
// mustn't close it.
let filtersOpen = $state(
	untrack(() => (filtersActive || selectedTag !== null) && !viewing),
);
let filterPanel: HTMLElement | undefined = $state();
// What the button counts: each filter from the address, and the picked tag.
const filterCount = $derived(
	[
		data.filters.usedBy.length > 0,
		data.filters.createdBy,
		data.filters.createdSince,
		data.filters.updatedSince,
		activeTag,
	].filter(Boolean).length,
);

// The button stays stuck while the list scrolls, but the panel sits above the
// list, so opening it from further down brings it into view.
async function toggleFilters() {
	filtersOpen = !filtersOpen;
	if (!filtersOpen) return;
	await tick();
	// The row above the panel is stuck over the top of the screen; scrolling to
	// the panel's start stops short of it, by app.css's scroll-padding.
	const covered = filterPanel?.previousElementSibling?.getBoundingClientRect();
	if (
		filterPanel &&
		covered &&
		filterPanel.getBoundingClientRect().top < covered.bottom
	) {
		filterPanel.scrollIntoView({ block: 'start' });
	}
}

// Typing a year reports each digit as a date of its own, 0002 before 2025:
// those wait, so a reload can't overwrite what's still being typed.
function applyDate(value: string) {
	if (value === '' || value >= '1000') applyFilters();
}

function applyFilters() {
	const next: ObjectFilters = { usedBy: filterUsedBy };
	if (filterCreatedBy) next.createdBy = filterCreatedBy;
	if (filterCreatedSince) next.createdSince = filterCreatedSince;
	if (filterUpdatedSince) next.updatedSince = filterUpdatedSince;
	// Still the one consumer's secrets, so still its view.
	if (data.filters.from && next.usedBy.join('\n') === viewing) {
		next.from = data.filters.from;
	}
	const from = current();
	const href = searchFor(next, 1, from.size, from.sort);
	void goto(href, { replace: true, reset: false });
}

// A new size starts again at page 1, keeping the filters. It doesn't fetch the
// list again: the page is cut from what is already loaded.
function changePageSize(size: number) {
	void goto(searchFor(data.filters, 1, size), { reset: false });
}

// clearFilters resets the form and the URL, and the text and tag filters
// with them, so "no match" always has one way out.
function clearFilters() {
	filterUsedBy = [];
	filterCreatedBy = '';
	filterCreatedSince = '';
	filterUpdatedSince = '';
	query = '';
	selectedTag = null;
	const none = { query: '', tag: null };
	const href = searchFor({ usedBy: [] }, 1, pageSize, sort, none);
	void goto(href, { replace: true, reset: false });
}

// The filters as chips beside the count, each removable on its own.
function removeFilter(change: (from: ObjectFilters) => Partial<ObjectFilters>) {
	// A removal still loading is where the next one starts from.
	const to = navigating.to?.url;
	const current =
		to?.pathname === page.url.pathname
			? parseObjectFilters(to.searchParams)
			: data.filters;
	const next: ObjectFilters = { ...current, ...change(current) };
	filterUsedBy = [...next.usedBy];
	filterCreatedBy = next.createdBy ?? '';
	filterCreatedSince = next.createdSince ?? '';
	filterUpdatedSince = next.updatedSince ?? '';
	void goto(searchFor(next, 1, pageSize), { replace: true, reset: false });
}

const chips = $derived.by(() => {
	const { usedBy, createdBy, createdSince, updatedSince } = data.filters;
	const list = usedBy.map((consumer) => ({
		label: `used by: ${consumer}`,
		remove: `Remove used by filter ${consumer}`,
		onremove: () =>
			removeFilter((from) => ({
				usedBy: from.usedBy.filter((c) => c !== consumer),
			})),
	}));
	const add = (name: string, value: string, onremove: () => void) =>
		list.push({
			label: `${name}: ${value}`,
			remove: `Remove ${name} filter`,
			onremove,
		});
	if (createdBy) {
		add('created by', createdBy, () =>
			removeFilter(() => ({ createdBy: undefined })),
		);
	}
	if (createdSince) {
		add('created since', createdSince, () =>
			removeFilter(() => ({ createdSince: undefined })),
		);
	}
	if (updatedSince) {
		add('updated since', updatedSince, () =>
			removeFilter(() => ({ updatedSince: undefined })),
		);
	}
	if (activeTag) add('tag', activeTag, () => narrow({ tag: null }));
	if (query) {
		list.push({
			label: `\u201c${query}\u201d`,
			remove: 'Remove text filter',
			onremove: () => narrow({ query: '' }),
		});
	}

	return list;
});
const summary = $derived(
	chips.length > 0
		? countLabel(filteredObjects.length, 'secret', data.total)
		: countLabel(filteredObjects.length, 'secret'),
);

// Which card's copy button is showing its "Copied" state, and the timer
// that reverts it. One slot, so a newer copy replaces an older one.
let copiedId: string | null = $state(null);
const copier = createCopier<string>((id) => (copiedId = id));
onDestroy(copier.dispose);

// The sealed value is fetched when Copy sealed is pressed, never on load:
// fetching it records a read.
let copiedSealedId: string | null = $state(null);
let failedSealedId: string | null = $state(null);
const sealedCopier = createCopier<string>(
	(id) => (copiedSealedId = id),
	(id) => (failedSealedId = id),
);
onDestroy(sealedCopier.dispose);

// What a row's Copy sealed button says, and what a screen reader hears: the
// same state, with the secret's name in it so a list of rows isn't a list of
// identical buttons.
function sealedLabel(object: ObjectMetadata) {
	const of = `sealed value of ${object.slug}`;
	if (copiedSealedId === object.id)
		return { text: 'Copied', name: `Copied ${of}` };
	if (failedSealedId === object.id)
		return { text: 'Couldn’t copy', name: `Couldn’t copy ${of}` };

	return { text: 'Copy sealed', name: `Copy ${of}` };
}

// How many variants each name holds. A name with one reads as it always
// did; with several, each row and dialog says which consumers it is for.
const variantCounts = $derived(
	// Counted over every secret: a consumer filter hides siblings.
	(data.everything ?? data.objects).reduce((counts, o) => {
		counts.set(o.slug, (counts.get(o.slug) ?? 0) + 1);
		return counts;
	}, new Map<string, number>()),
);

function variantLabelFor(object: ObjectMetadata): string {
	return variantLabel(object.used_by, variantCounts.get(object.slug) ?? 0);
}

let createOpen = $state(false);
let createError = $state('');
let createSlug = $state('');
let createValue = $state('');
let createDescription = $state('');
let createTags = $state('');
let createTagsError = $state('');
let createUsedBy: string[] = $state([]);
let createEntries: ConsumerEntry[] = $state([]);
// Opt-in, never sticky across opens - specs/secret-objects/spec.md's
// "Owner recipient is not the default" scenario (tasks.md's 5.2).
let createKeepReadableCopy = $state(false);

// Recomputed on every keystroke/selection so the "Create" button and its
// zero-recipient warning below track the current form state, not just
// its value at submit time.
const createRecipients = $derived(
	resolveRecipients(createUsedBy, createEntries),
);
// The recipients Value actually gets sealed to: every resolved consumer,
// plus the owner's own public key when the checkbox is checked - the
// checkbox alone can satisfy "at least one recipient" below, so a secret
// meant only for the owner never needs a placeholder consumer
// (specs/secret-objects/spec.md's "Opt-in owner-recipient inclusion at
// create time" requirement).
const createEffectiveRecipients = $derived(
	createKeepReadableCopy && data.ownerPublicKey
		? [...createRecipients.recipients, data.ownerPublicKey]
		: createRecipients.recipients,
);

function resetCreateForm() {
	createSlug = '';
	createValue = '';
	createDescription = '';
	createTags = '';
	createTagsError = '';
	createUsedBy = [];
	createKeepReadableCopy = false;
	createError = '';
}

async function submitCreate(event: SubmitEvent) {
	event.preventDefault();
	createError = '';

	const tags = parseTags(createTags);
	const tagsError = validateTags(tags);
	createTagsError = tagsError ?? '';
	if (tagsError) {
		return;
	}

	// A secret sealed to zero recipients could never be decrypted by
	// anyone - the create/edit modes this replaces at least produced
	// something a consumer's own tooling could read; this guards against
	// silently shipping something strictly worse
	// (openspec/changes/client-side-encryption/tasks.md's 4.3).
	if (createEffectiveRecipients.length === 0) {
		createError =
			'Add at least one consumer with a registered public key, or keep a readable copy for yourself, before creating this secret.';
		return;
	}

	const plaintext = normalizeValue(createValue);
	if (plaintext === '') {
		createError = 'Enter a value.';
		return;
	}

	try {
		const value = await sealValue(plaintext, createEffectiveRecipients);
		await createObject({
			slug: createSlug,
			value,
			description: createDescription || undefined,
			tags: tags.length > 0 ? tags : undefined,
			used_by: createUsedBy.length > 0 ? createUsedBy : undefined,
			keep_readable_copy: createKeepReadableCopy || undefined,
		});
		createOpen = false;
		resetCreateForm();
		await invalidate('app:objects');
		// A create can introduce a consumer the directory page hasn't seen
		// yet, or add to an existing one's count.
		await invalidate('app:consumers');
	} catch (err) {
		createError = apiErrorMessage(err, 'Failed to create the secret.');
	}
}

let editDialog: EditSecretDialog | undefined = $state();

// A change can introduce a consumer the directory page hasn't seen yet, or
// drop the last secret recording one, so both lists are read again.
async function reload() {
	await invalidate('app:objects');
	await invalidate('app:consumers');
}

const detailsHref = (object: ObjectMetadata) =>
	`/secrets/${encodeURIComponent(object.slug)}?id=${encodeURIComponent(object.id)}`;

// The tags a row shows before it says how many more there are.
const TAGS_SHOWN = 2;

// Anywhere on a row that isn't a control opens the secret. The name link
// stays the keyboard way in; a press on a control, or the end of a text
// selection, doesn't count (alrayyes/hush-hush#1408).
function openRow(event: MouseEvent, object: ObjectMetadata) {
	const target = event.target;
	if (!(target instanceof Element)) return;
	// A new-tab or non-primary click is the browser's to handle.
	if (
		event.button !== 0 ||
		event.metaKey ||
		event.ctrlKey ||
		event.shiftKey ||
		event.altKey
	)
		return;
	if (target.closest('a, button, input, select, textarea')) return;
	if (window.getSelection()?.toString()) return;
	void goto(detailsHref(object));
}

let consumersOpen = $state(false);
let consumersObject: ObjectMetadata | null = $state(null);

function openConsumers(object: ObjectMetadata) {
	consumersObject = object;
	consumersOpen = true;
}
</script>

<svelte:head>
	<title>{viewing ? `Secrets for ${viewing}` : 'Secrets'} - hush-hush</title>
</svelte:head>

<main class="mx-auto my-8 max-w-280 px-4">
	<header class="flex flex-wrap items-center justify-between gap-2">
		{#if viewing}
			<div class="w-full">
				<a href={data.filters.from} class="inline-flex min-h-11 items-center text-sm underline compact:min-h-9">← Consumers</a>
			</div>
		{/if}
		<div class="flex min-w-0 items-center gap-2">
			{#if viewing}
				<h1 class="min-w-0 break-words">Secrets for {viewing}</h1>
			{:else}
				<h1>Secrets</h1>
			{/if}
			<HelpButton />
		</div>
		<Dialog.Root bind:open={createOpen}>
			<Dialog.Trigger class={buttonVariants({ variant: 'default' })}>
				New secret
			</Dialog.Trigger>
			<Dialog.Content>
				<Dialog.Header>
					<Dialog.Title>Create a secret</Dialog.Title>
				</Dialog.Header>
				<form onsubmit={submitCreate}>
					<div class="space-y-4">
						<div class="space-y-1">
							<Label for="create-id">Name</Label>
							<Input id="create-id" class="w-full" bind:value={createSlug} required />
						</div>

						<div class="space-y-1">
							<Label for="create-value">Value</Label>
							<Textarea
								id="create-value"
								class="w-full"
								bind:value={createValue}
								{...valueFieldAttributes}
								required
								rows={4}
							/>
						</div>

						<div class="space-y-1">
							<Label for="create-description">Description</Label>
							<Input id="create-description" class="w-full" bind:value={createDescription} />
						</div>

						<div class="space-y-1">
							<Label for="create-tags">Tags</Label>
							<Input
								id="create-tags"
								class="w-full"
								bind:value={createTags}
								oninput={() => (createTagsError = '')}
								aria-invalid={createTagsError ? true : undefined}
								aria-describedby={createTagsError ? 'create-tags-hint create-tags-error' : 'create-tags-hint'}
							/>
							<p id="create-tags-hint" class="text-sm text-text-muted">
								Optional. Separate with commas, up to {TAGS_MAX_ITEMS}. Lowercase
								letters, numbers and . _ / - only.
							</p>
							{#if createTagsError}
								<p id="create-tags-error" role="alert" class="text-sm text-error">
									{createTagsError}
								</p>
							{/if}
						</div>

						<div class="space-y-1">
							<Label for="create-used-by">Used by</Label>
							<ConsumerCombobox
								id="create-used-by"
								bind:value={createUsedBy}
								bind:entries={createEntries}
							/>
							<p class="text-sm text-text-muted">
								Sealed in your browser with age, to the registered public keys
								of the consumers selected above - never sent in the clear.
							</p>
						</div>

						{#if data.ownerPublicKey}
							<div class="flex items-center gap-2">
								<Checkbox
									id="create-keep-readable-copy"
									bind:checked={createKeepReadableCopy}
								/>
								<Label for="create-keep-readable-copy">
									Keep a readable copy for yourself
								</Label>
							</div>
						{/if}

						{#if createEffectiveRecipients.length === 0}
							<p role="alert" class="font-bold text-warning">
								Add at least one consumer with a registered public key, or keep
								a readable copy for yourself - a secret sealed to nobody could
								never be decrypted.
							</p>
						{/if}

						{#if createError}
							<p role="alert" class="text-error">{createError}</p>
						{/if}
					</div>

					<Dialog.Footer class="mt-4">
						<Dialog.Close class={buttonVariants({ variant: 'outline' })}>
							Cancel
						</Dialog.Close>
						<Button type="submit" disabled={createEffectiveRecipients.length === 0}>
							Create
						</Button>
					</Dialog.Footer>
				</form>
			</Dialog.Content>
		</Dialog.Root>
	</header>


	<!-- Only this row stays stuck (#1245). app.css pads the scroll by its height,
		so nothing focused hides under it. -->
	<div data-sticky-search class="sticky top-0 z-10 flex gap-2 bg-background py-2">
		<ClearableInput
			wrapperClass="min-w-0 flex-1"
			aria-label="Filter secrets"
			placeholder="Filter by id or description"
			bind:value={() => query, (value) => narrow({ query: value })}
		/>
		<Button
			type="button"
			variant="outline"
			class="min-h-11 compact:min-h-9"
			aria-expanded={filtersOpen}
			aria-controls="secret-filters"
			onclick={toggleFilters}
		>
			Filters
			{#if filterCount > 0}
				<span class="rounded-full bg-primary px-2 text-xs text-primary-foreground">
					{filterCount}<span class="sr-only">{' active'}</span>
				</span>
			{/if}
		</Button>
	</div>

	<div id="secret-filters" class="mb-3" bind:this={filterPanel}>
		{#if tagPills.length > 0}
			<div role="group" aria-label="Filter by tag" class={['mt-2 flex-wrap gap-2 md:flex', filtersOpen ? 'flex' : 'hidden']}>
				<Button
					type="button"
					size="sm"
					class={pillClass}
					variant="outline"
					aria-pressed={activeTag === null}
					onclick={() => narrow({ tag: null })}
				>
					{#if activeTag === null}<CheckIcon aria-hidden="true" data-testid="tag-tick" />{/if}
					All ({data.objects.length})
				</Button>
				{#each tagPills as pill (pill.tag)}
					{const pressed = $derived(activeTag === pill.tag)}
					<Button
						type="button"
						size="sm"
						class={pillClass}
						variant="outline"
						aria-pressed={pressed}
						onclick={() => narrow({ tag: pill.tag })}
					>
						{#if pressed}<CheckIcon aria-hidden="true" data-testid="tag-tick" />{/if}
						<TagDot tag={pill.tag} />
						{pill.tag} ({pill.count})
					</Button>
				{/each}
			</div>
		{/if}

		{#if filtersOpen}
			<div class="mt-3 space-y-4 rounded-lg border border-border p-3">
				<div class="space-y-1">
					<Label for="filter-used-by">Used by any of</Label>
					<ConsumerCombobox
						id="filter-used-by"
						inputClass="h-11 compact:h-9"
						bind:value={
							() => filterUsedBy,
							(names) => {
								filterUsedBy = names;
								applyFilters();
							}
						}
					/>
				</div>
				<div class="grid gap-4 md:grid-cols-3">
					<div class="space-y-1">
						<Label for="filter-created-by">Created by</Label>
						<select
							id="filter-created-by"
							class="h-11 compact:h-9 w-full cursor-pointer rounded-lg border border-input bg-background px-3 text-sm"
							bind:value={filterCreatedBy}
							onchange={applyFilters}
						>
							<option value="">Anyone</option>
							{#each creators as creator (creator)}
								<option value={creator}>{creator}</option>
							{/each}
						</select>
					</div>
					<div class="space-y-1">
						<Label for="filter-created-since">Created since</Label>
						<Input id="filter-created-since" type="date" class="h-11 compact:h-9 w-full" bind:value={filterCreatedSince} onchange={(event) => applyDate(event.currentTarget.value)} />
					</div>
					<div class="space-y-1">
						<Label for="filter-updated-since">Updated since</Label>
						<Input id="filter-updated-since" type="date" class="h-11 compact:h-9 w-full" bind:value={filterUpdatedSince} onchange={(event) => applyDate(event.currentTarget.value)} />
					</div>
				</div>
				<div class="flex flex-wrap gap-2">
					<Button type="button" variant="outline" class="min-h-11 compact:min-h-9" onclick={clearFilters}>
						Clear filters
					</Button>
				</div>
			</div>
		{/if}
	</div>

	{#if data.objects.length > 0 || chips.length > 0}
		<ResultCount
			{summary}
			{chips}
			onclearall={chips.length > 0 ? clearFilters : undefined}
		/>
	{/if}

	{#if data.objects.length === 0}
		<p>No secrets stored yet.</p>
	{:else}
		{#if filteredObjects.length === 0}
			<p>
				No secrets match{query ? ` “${query}”` : ' these filters'}.
				{#if query || activeTag || filtersActive}
					<Button type="button" variant="outline" class="ml-2 min-h-11 compact:min-h-9" onclick={clearFilters}>
						Clear filters
					</Button>
				{/if}
			</p>
		{/if}

		<p role="status" class="sr-only">
			{#if copiedSealedId}
				Copied the sealed value.
			{:else if failedSealedId}
				Couldn’t copy.
			{/if}
		</p>

		<ul aria-label="Secrets" class="m-0 grid list-none gap-3 p-0 md:grid-cols-2 lg:hidden">
			{#each pagedObjects as object (object.id)}
				<!-- A press on the card is a mouse shortcut; the name link is the
					keyboard route, so no key handler belongs here. -->
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
				<li
					class="min-w-0 cursor-pointer space-y-2 rounded-lg border border-border bg-background p-4"
					onclick={(event) => openRow(event, object)}
				>
					<div class="flex items-start justify-between gap-2">
						<a
							href={detailsHref(object)}
							class="flex min-h-11 min-w-0 items-center break-all font-mono text-sm font-semibold underline compact:min-h-9"
							>{object.slug}</a
						>
						<Button
							variant="outline"
							class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9"
							aria-label={copiedId === object.id
								? `Copied ${object.slug}`
								: `Copy slug ${object.slug}`}
							onclick={() => copier.copy(object.id, object.slug)}
						>
							{#if copiedId === object.id}
								<CheckIcon aria-hidden="true" />
							{:else}
								<CopyIcon aria-hidden="true" />
							{/if}
							{copiedId === object.id ? 'Copied' : 'Copy'}
						</Button>
					</div>
					{#if object.description}
						<p class="m-0 break-words text-sm">{object.description}</p>
					{/if}
					<p class="m-0">
						<ConsumerSummary
							consumers={object.used_by}
							name={object.slug}
							onmore={() => openConsumers(object)}
						/>
					</p>
					{#if object.tags.length > 0}
						<div class="flex flex-wrap gap-1">
							{#each object.tags.slice(0, TAGS_SHOWN) as tag (tag)}
								<span
									data-testid="tag"
									class="inline-flex max-w-full items-center gap-1 break-all rounded-full border border-border px-2 py-0.5 text-xs text-text-muted"
									><TagDot {tag} />{tag}</span
								>
							{/each}
							{#if object.tags.length > TAGS_SHOWN}
								<span
									class="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs text-text-muted"
									title={object.tags.slice(TAGS_SHOWN).join(', ')}
									>+{object.tags.length - TAGS_SHOWN} more</span
								>
							{/if}
						</div>
					{/if}
					{#if object.updated_at}
						<p class="m-0 text-sm text-text-muted">
							Updated
							<time datetime={object.updated_at} title={object.updated_at}>
								{formatTimestamp(object.updated_at)}
							</time>
							{#if object.updated_by}
								by {actorName(object.updated_by)}
							{/if}
						</p>
					{/if}
					<div class="flex flex-wrap gap-2">
						<Button variant="outline" class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9" onclick={() => editDialog?.open(object, variantLabelFor(object))}>
							Edit
						</Button>
						<Button
							variant="outline"
							class="min-h-11 compact:min-h-9"
							aria-label={sealedLabel(object).name}
							onclick={() => sealedCopier.copyFrom(object.id, () => getObjectValue(object.slug, object.id))}
						>
							{sealedLabel(object).text}
						</Button>
					</div>
				</li>
			{/each}
		</ul>

		<table class="responsive-table hidden text-sm lg:table">
			<thead>
				<tr>
					<SortHeader label="Id" order={orderOf('id')} onsort={() => sortBy('id')} />
					<SortHeader label="Description" order={orderOf('description')} onsort={() => sortBy('description')} />
					<SortHeader label="Tags" order={orderOf('tags')} onsort={() => sortBy('tags')} />
					<SortHeader label="Updated" order={orderOf('updated')} onsort={() => sortBy('updated')} />
					<th scope="col" class="px-3 py-3 xl:px-4">Actions</th>
				</tr>
			</thead>
			<tbody>
				{#each pagedObjects as object (object.id)}
					<!-- A press on the row is a mouse shortcut; the name link is the
						keyboard route, so no key handler belongs here. -->
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
					<tr class="cursor-pointer" onclick={(event) => openRow(event, object)}>
						<td data-label="Id">
							<!-- A fixed width, so a long consumer name is cut off here
								rather than widening the column. -->
							<div class="flex w-44 items-center gap-1 xl:w-52">
								<a
									href={detailsHref(object)}
									class="flex min-h-11 min-w-0 flex-1 items-center break-all underline compact:min-h-9"
									title={object.slug}>{object.slug}</a
								>
								<Button
									variant="ghost"
									size="sm"
									class="min-h-11 compact:min-h-9"
									aria-label={copiedId === object.id
										? `Copied ${object.slug}`
										: `Copy slug ${object.slug}`}
									onclick={() => copier.copy(object.id, object.slug)}
								>
									{#if copiedId === object.id}
										<CheckIcon aria-hidden="true" />
									{:else}
										<CopyIcon aria-hidden="true" />
									{/if}
								</Button>
							</div>
							<div class="w-44 xl:w-52">
								<ConsumerSummary
									consumers={object.used_by}
									name={object.slug}
									onmore={() => openConsumers(object)}
								/>
							</div>
						</td>
						<!-- w-full gives this column whatever the others leave. -->
						<td data-label="Description" class="w-full">
							<span class="line-clamp-2 wrap-anywhere" title={object.description ?? ''}>
								{object.description ?? ''}
							</span>
						</td>
						<td data-label="Tags">
							{#if object.tags.length > 0}
								<div class="flex w-max max-w-20 flex-wrap gap-1 xl:max-w-24">
									{#each object.tags.slice(0, TAGS_SHOWN) as tag (tag)}
										<span
											data-testid="tag"
											title={tag}
											class="inline-flex max-w-full items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-text-muted"
											><TagDot {tag} /><span class="truncate">{tag}</span></span
										>
									{/each}
									{#if object.tags.length > TAGS_SHOWN}
										<span
											class="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs text-text-muted"
											title={object.tags.slice(TAGS_SHOWN).join(', ')}
											>+{object.tags.length - TAGS_SHOWN} more</span
										>
									{/if}
								</div>
							{/if}
						</td>
						<td data-label="Updated">
							{#if object.updated_at}
								<time class="whitespace-nowrap" datetime={object.updated_at} title={object.updated_at}>
									{formatTimestamp(object.updated_at)}
								</time>
							{/if}
							{#if object.updated_by}
								<span
									class="block max-w-36 truncate text-xs text-text-muted"
									title={actorName(object.updated_by)}>by {actorName(object.updated_by)}</span
								>
							{/if}
						</td>
						<!-- The card list above offers the same actions; e2e/layout-parity.ts
							fails if the two drift (alrayyes/hush-hush#577). -->
						<td data-label="Actions" class="row-actions">
							<div class="flex items-center justify-end gap-1.5">
								<Button
									variant="outline"
									size="sm"
									class="min-h-11 compact:min-h-9"
									onclick={() => editDialog?.open(object, variantLabelFor(object))}
								>
									Edit
								</Button>
								<Button
									variant="outline"
									size="sm"
									class="min-h-11 compact:min-h-9"
									aria-label={sealedLabel(object).name}
									onclick={() => sealedCopier.copyFrom(object.id, () => getObjectValue(object.slug, object.id))}
								>
									{sealedLabel(object).text}
								</Button>
							</div>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>

		<Pager
			page={currentPage}
			total={filteredObjects.length}
			{pageSize}
			href={pageHref}
			label="Secrets pages"
			sizeOptions={SECRETS_SIZES}
			onSizeChange={changePageSize}
		/>
	{/if}
</main>

<Dialog.Root bind:open={consumersOpen}>
	<Dialog.Content>
		{#if consumersObject}
			{const total = $derived(consumersObject.used_by?.length ?? 0)}
			<Dialog.Header>
				<Dialog.Title>Consumers of {consumersObject.slug}</Dialog.Title>
				<Dialog.Description>
					{total} {total === 1 ? 'consumer' : 'consumers'}{variantLabelFor(consumersObject)
						? `. ${variantLabelFor(consumersObject)}`
						: ''}
				</Dialog.Description>
			</Dialog.Header>
			<ConsumerList consumers={consumersObject.used_by ?? []} id="all-consumers" />
			<Dialog.Footer>
				<Dialog.Close class={buttonVariants({ variant: 'outline' })}>Close</Dialog.Close>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<EditSecretDialog
	bind:this={editDialog}
	ownerPublicKey={data.ownerPublicKey}
	onsaved={reload}
/>

