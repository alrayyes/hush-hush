<script lang="ts">
import CheckIcon from '@lucide/svelte/icons/check';
import CopyIcon from '@lucide/svelte/icons/copy';
import { onDestroy, tick, untrack } from 'svelte';
import {
	ApiError,
	type ConsumerEntry,
	createObject,
	deleteObject,
	getObjectValue,
	type ObjectMetadata,
	patchObject,
	updateObject,
} from '#lib/api.js';
import { TAGS_MAX_ITEMS } from '#lib/api-limits.js';
import { actorName } from '#lib/attribution.js';
import ClearableInput from '#lib/ClearableInput.svelte';
import ConsumerCombobox from '#lib/ConsumerCombobox.svelte';
import ConsumerList from '#lib/ConsumerList.svelte';
import ConsumerSummary from '#lib/ConsumerSummary.svelte';
import { createCopier } from '#lib/clipboard.js';
import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import { Checkbox } from '#lib/components/ui/checkbox/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { Input } from '#lib/components/ui/input/index.js';
import { Label } from '#lib/components/ui/label/index.js';
import { Textarea } from '#lib/components/ui/textarea/index.js';
import { variantLabel } from '#lib/consumers.js';
import { countLabel } from '#lib/count.js';
import { formatTimestamp } from '#lib/datetime.js';
import { recoverEscrowedIdentity } from '#lib/identity.js';
import { detailChanges, needsReseal } from '#lib/object-details.js';
import {
	hasActiveFilters,
	matchesFilters,
	OBJECT_COLUMNS,
	OBJECT_SORT_VALUES,
	type ObjectColumn,
	type ObjectFilters,
	objectFiltersToSearch,
	parseObjectFilters,
	parsePage,
} from '#lib/object-filters.js';
import Pager from '#lib/Pager.svelte';
import { slicePage } from '#lib/pageMath.js';
import { parsePageSize, SECRETS_SIZES } from '#lib/pageSize.js';
import ResultCount from '#lib/ResultCount.svelte';
import SortHeader from '#lib/SortHeader.svelte';
import { resealValue, resolveRecipients, sealValue } from '#lib/sealing.js';
import { nextSort, parseSort, type Sort, sortRows } from '#lib/table-sort.js';
import {
	filterByTag,
	formatTags,
	parseTags,
	tagCounts,
	validateTags,
} from '#lib/tags.js';
import { normalizeValue, valueFieldAttributes } from '#lib/value-field.js';
import { goto, invalidate } from '$app/navigation';
import { navigating, page } from '$app/state';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();

function apiErrorMessage(err: unknown, fallback: string): string {
	return err instanceof ApiError ? err.message : fallback;
}

let query = $state('');
let selectedTag: string | null = $state(null);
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
): string {
	return `/${objectFiltersToSearch(filters, n, size, order)}`;
}

// A new order starts at its first page, and replaces the history entry. Applying
// filters reads the list again, so a press counts from the address that's on its
// way, if it's still this page's.
function sortBy(column: ObjectColumn) {
	const to = navigating.to?.url;
	const pending =
		to?.pathname === page.url.pathname ? to.searchParams : undefined;
	const filters = pending ? parseObjectFilters(pending) : data.filters;
	const size = pending ? parsePageSize(pending, SECRETS_SIZES) : pageSize;
	const from = pending ? parseSort(pending, OBJECT_COLUMNS) : sort;
	const href = searchFor(filters, 1, size, nextSort(from, column));
	void goto(href, { replace: true, reset: false });
}

function pageHref(n: number): string {
	return searchFor(data.filters, n, pageSize);
}

// The text and tag filters are local state, not URL: narrowing the list sends
// the reader back to page 1, so they never land on a page that no longer
// exists. The first run is the page loading, which must keep ?page=.
let narrowed = untrack(() => ({ query, tag: activeTag }));
$effect(() => {
	const next = { query, tag: activeTag };
	if (next.query === narrowed.query && next.tag === narrowed.tag) return;
	narrowed = next;
	untrack(() => {
		if (currentPage > 1) {
			void goto(pageHref(1), { replace: true, reset: false });
		}
	});
});

// The filter form, seeded once from the URL's filters. Apply writes them
// back to the URL, which reloads the list; the URL, not this state, is what
// survives a reload.
let filterUsedBy: string[] = $state(untrack(() => [...data.filters.usedBy]));
let filterCreatedBy = $state(untrack(() => data.filters.createdBy ?? ''));
let filterCreatedSince = $state(untrack(() => data.filters.createdSince ?? ''));
let filterUpdatedSince = $state(untrack(() => data.filters.updatedSince ?? ''));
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

// The Filters panel starts open on an address that filters, and after that
// opens and closes with its button.
let filtersOpen = $derived(filtersActive);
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

function applyFilters(event: SubmitEvent) {
	event.preventDefault();
	const next: ObjectFilters = { usedBy: filterUsedBy };
	if (filterCreatedBy) next.createdBy = filterCreatedBy;
	if (filterCreatedSince) next.createdSince = filterCreatedSince;
	if (filterUpdatedSince) next.updatedSince = filterUpdatedSince;
	void goto(searchFor(next, 1, pageSize), { reset: false });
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
	// Already handled: this goes to page 1 itself, and the narrowing effect
	// would send it back to the filters being cleared.
	narrowed = { query: '', tag: null };
	void goto(searchFor({ usedBy: [] }, 1, pageSize), { reset: false });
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
	void goto(searchFor(next, 1, pageSize), { reset: false });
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
	if (activeTag) add('tag', activeTag, () => (selectedTag = null));
	if (query) {
		list.push({
			label: `\u201c${query}\u201d`,
			remove: 'Remove text filter',
			onremove: () => (query = ''),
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

// How many variants each name holds. A name with one reads as it always
// did; with several, each row and dialog says which consumers it is for.
const variantCounts = $derived(
	data.objects.reduce((counts, o) => {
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

let editOpen = $state(false);
let editSlug = $state('');
// The variant being edited: a name can hold several (ADR 33), and the API
// only edits one when told which.
let editId = $state('');
// Only set when the name has several variants, so the dialog can say which.
let editVariant = $state('');
let editValue = $state('');
let editNewSlug = $state('');
let editDescription = $state('');
// What the fields opened with, so an unchanged one isn't sent.
let editInitialDescription = '';
let editTags = $state('');
// What the field opened with, so an untouched field isn't sent at all.
let editInitialTags: string[] = [];
let editTagsError = $state('');
let editUsedBy: string[] = $state([]);
let editEntries: ConsumerEntry[] = $state([]);
let editInitialUsedBy: string[] = [];
let editError = $state('');
// Independent of whatever a previous create or update on this same
// object requested - an update reseals the whole value from scratch, and
// the server never persists this flag to read it back from
// (api/openapi.yaml's KeepReadableCopy schema).
let editKeepReadableCopy = $state(false);

const editRecipients = $derived(resolveRecipients(editUsedBy, editEntries));
// No new value typed: the stored one is opened in the browser with the
// owner's own key and sealed again, so the owner key is always a
// recipient, whatever the checkbox says.
const editResealing = $derived(normalizeValue(editValue) === '');
const editEffectiveRecipients = $derived(
	(editKeepReadableCopy || editResealing) && data.ownerPublicKey
		? [...editRecipients.recipients, data.ownerPublicKey]
		: editRecipients.recipients,
);

function openEdit(object: ObjectMetadata) {
	editSlug = object.slug;
	editId = object.id;
	editVariant = variantLabelFor(object);
	editValue = '';
	// Copied, not the same array reference data.objects holds - the
	// combobox mutates this in place as the user picks/adds consumers,
	// and canceling shouldn't leave that mutation sitting on data the
	// server never actually received.
	editUsedBy = [...(object.used_by ?? [])];
	editKeepReadableCopy = false;
	editError = '';
	editNewSlug = object.slug;
	editInitialDescription = object.description ?? '';
	editDescription = editInitialDescription;
	editInitialUsedBy = [...editUsedBy];
	editInitialTags = [...object.tags];
	editTags = formatTags(editInitialTags);
	editTagsError = '';
	editOpen = true;
}

// resealStoredValue opens the stored value with the owner's escrowed key
// (a passkey touch) and seals it to the edited recipients, so a consumer can
// be added or removed without anyone typing the value. The plaintext stays
// inside resealValue: it is never shown, put in a field or logged. Returns
// undefined, with editError set, when the browser can't do it.
async function resealStoredValue(): Promise<string | undefined> {
	const identity = await recoverEscrowedIdentity();
	if (!identity) {
		editError =
			"Your passkey couldn't unlock your key here. Type the value to re-seal this secret.";
		return undefined;
	}

	const stored = await getObjectValue(editSlug, editId);
	try {
		return await resealValue(stored, identity, editEffectiveRecipients);
	} catch {
		editError =
			"This secret has no readable copy, so it can't be re-sealed without its value. Type the value.";
		return undefined;
	}
}

async function submitEdit(event: SubmitEvent) {
	event.preventDefault();
	editError = '';

	const tags = parseTags(editTags);
	const tagsError = validateTags(tags);
	editTagsError = tagsError ?? '';
	if (tagsError) {
		return;
	}

	const plaintext = normalizeValue(editValue);
	// Only a typed value, a changed consumer list or a readable copy go
	// through the update, which seals again. The id, description and tags are
	// a PATCH and leave the ciphertext, and so the passkey touch, out of it.
	const sealing = needsReseal({
		value: plaintext,
		keepReadableCopy: editKeepReadableCopy,
		usedBy: editUsedBy,
		initialUsedBy: editInitialUsedBy,
	});
	const changes = detailChanges(
		{
			slug: editSlug,
			description: editInitialDescription,
			tags: editInitialTags,
		},
		{ slug: editNewSlug, description: editDescription, tags },
	);

	if (sealing && editEffectiveRecipients.length === 0) {
		editError =
			'Add at least one consumer with a registered public key, or keep a readable copy for yourself, before saving this secret.';
		return;
	}

	try {
		if (sealing) {
			let value: string;
			if (editResealing) {
				const resealed = await resealStoredValue();
				if (resealed === undefined) {
					return;
				}
				value = resealed;
			} else {
				value = await sealValue(plaintext, editEffectiveRecipients);
			}
			await updateObject(
				editSlug,
				value,
				editUsedBy,
				editKeepReadableCopy,
				undefined,
				editId,
			);
			// Saved. If the PATCH below fails, a retry mustn't seal (and ask for a
			// passkey touch) a second time.
			editValue = '';
			editKeepReadableCopy = false;
			editInitialUsedBy = [...editUsedBy];
		}
		if (changes) {
			await patchObject(editSlug, editId, changes);
		}
		editOpen = false;
		await invalidate('app:objects');
		// An edit can introduce a consumer the directory page hasn't seen
		// yet, or drop the last secret recording an existing one.
		await invalidate('app:consumers');
	} catch (err) {
		editError = apiErrorMessage(err, 'Failed to update the secret.');
	}
}

let viewOpen = $state(false);
let viewSlug = $state('');
let viewId = '';
let viewVariant = $state('');
let viewValue = $state('');
let viewUsedBy: string[] = $state([]);
let viewError = $state('');

async function openView(object: ObjectMetadata) {
	viewSlug = object.slug;
	viewVariant = variantLabelFor(object);
	viewId = object.id;
	viewValue = '';
	viewUsedBy = object.used_by ?? [];
	viewOpen = true;

	await loadViewValue();
}

async function loadViewValue() {
	viewError = '';

	try {
		viewValue = await getObjectValue(viewSlug, viewId);
	} catch (err) {
		viewError = apiErrorMessage(err, 'The server didn’t answer. Try again.');
	}
}

let consumersOpen = $state(false);
let consumersObject: ObjectMetadata | null = $state(null);

function openConsumers(object: ObjectMetadata) {
	consumersObject = object;
	consumersOpen = true;
}

let deleteOpen = $state(false);
let deleteSlug = $state('');
let deleteId = $state('');
let deleteVariant = $state('');
let deleteError = $state('');

function openDelete(object: ObjectMetadata) {
	deleteSlug = object.slug;
	deleteId = object.id;
	deleteVariant = variantLabelFor(object);
	deleteError = '';
	deleteOpen = true;
}

async function confirmDelete() {
	deleteError = '';

	try {
		await deleteObject(deleteSlug, deleteId);
		deleteOpen = false;
		await invalidate('app:objects');
		// A delete can remove a consumer's last secret, dropping it from
		// the directory entirely, or lower its count.
		await invalidate('app:consumers');
	} catch (err) {
		deleteError = apiErrorMessage(err, 'Failed to delete the secret.');
	}
}
</script>

<svelte:head>
	<title>Secrets - hush-hush</title>
</svelte:head>

<main class="mx-auto my-8 max-w-280 px-4">
	<header class="flex flex-wrap items-center justify-between gap-2">
		<h1>Secrets</h1>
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
							<Label for="create-id">Id</Label>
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
			bind:value={query}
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
					class="min-h-11 compact:min-h-9 rounded-full"
					variant={activeTag === null ? 'default' : 'outline'}
					aria-pressed={activeTag === null}
					onclick={() => (selectedTag = null)}
				>
					All ({data.objects.length})
				</Button>
				{#each tagPills as pill (pill.tag)}
					{@const pressed = activeTag === pill.tag}
					<Button
						type="button"
						size="sm"
						class="min-h-11 compact:min-h-9 rounded-full"
						variant={pressed ? 'default' : 'outline'}
						aria-pressed={pressed}
						onclick={() => (selectedTag = pill.tag)}
					>
						{pill.tag} ({pill.count})
					</Button>
				{/each}
			</div>
		{/if}

		{#if filtersOpen}
			<form class="mt-3 space-y-4 rounded-lg border border-border p-3" onsubmit={applyFilters}>
				<div class="space-y-1">
					<Label for="filter-used-by">Used by any of</Label>
					<ConsumerCombobox id="filter-used-by" bind:value={filterUsedBy} />
				</div>
				<div class="grid gap-4 md:grid-cols-3">
					<div class="space-y-1">
						<Label for="filter-created-by">Created by</Label>
						<select
							id="filter-created-by"
							class="h-9 w-full cursor-pointer rounded-md border border-input bg-background px-3 text-sm"
							bind:value={filterCreatedBy}
						>
							<option value="">Anyone</option>
							{#each creators as creator (creator)}
								<option value={creator}>{creator}</option>
							{/each}
						</select>
					</div>
					<div class="space-y-1">
						<Label for="filter-created-since">Created since</Label>
						<Input id="filter-created-since" type="date" class="w-full" bind:value={filterCreatedSince} />
					</div>
					<div class="space-y-1">
						<Label for="filter-updated-since">Updated since</Label>
						<Input id="filter-updated-since" type="date" class="w-full" bind:value={filterUpdatedSince} />
					</div>
				</div>
				<div class="flex flex-wrap gap-2">
					<Button type="submit" class="min-h-11 compact:min-h-9">Apply filters</Button>
					<Button type="button" variant="outline" class="min-h-11 compact:min-h-9" onclick={clearFilters}>
						Clear filters
					</Button>
				</div>
			</form>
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

		<ul aria-label="Secrets" class="m-0 grid list-none gap-3 p-0 md:grid-cols-2 lg:hidden">
			{#each pagedObjects as object (object.id)}
				<li class="min-w-0 space-y-2 rounded-lg border border-border bg-background p-4">
					<div class="flex items-start justify-between gap-2">
						<span class="min-w-0 break-all font-mono text-sm font-semibold">{object.slug}</span>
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
							touch
						/>
					</p>
					{#if object.tags.length > 0}
						<div class="flex flex-wrap gap-1">
							{#each object.tags as tag (tag)}
								<span
									data-testid="tag"
									class="max-w-full break-all rounded-full border border-border px-2 py-0.5 text-xs text-text-muted"
									>{tag}</span
								>
							{/each}
						</div>
					{/if}
					<p class="m-0">
						<span class="rounded-2xl bg-border-subtle px-2 py-1 text-xs">age-encrypted (X25519)</span>
					</p>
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
						<Button variant="outline" class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9" onclick={() => openView(object)}>
							View
						</Button>
						<Button
							href={`/secrets/${encodeURIComponent(object.slug)}?id=${encodeURIComponent(object.id)}`}
							variant="outline"
							class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9"
						>
							Inspect
						</Button>
						<Button variant="outline" class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9" onclick={() => openEdit(object)}>
							Edit
						</Button>
						<Button
							variant="destructive"
							class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9"
							onclick={() => openDelete(object)}
						>
							Delete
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
					<tr>
						<td data-label="Id">
							<!-- A fixed width, so a long consumer name is cut off here
								rather than widening the column. -->
							<span class="block w-44 break-all xl:w-52" title={object.slug}>{object.slug}</span>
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
									{#each object.tags as tag (tag)}
										<span
											data-testid="tag"
											title={tag}
											class="max-w-full truncate rounded-full border border-border px-2 py-0.5 text-xs text-text-muted"
											>{tag}</span
										>
									{/each}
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
						<td data-label="Actions" class="row-actions min-w-36">
							<div class="flex flex-wrap items-center justify-end gap-1.5 xl:flex-nowrap">
								<Button
									variant="outline"
									size="sm"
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
									<span class="sr-only">{copiedId === object.id ? 'Copied' : 'Copy'}</span>
								</Button>
								<Button
									href={`/secrets/${encodeURIComponent(object.slug)}?id=${encodeURIComponent(object.id)}`}
									variant="outline"
									size="sm"
								>
									Inspect
								</Button>
								<Button variant="outline" size="sm" onclick={() => openView(object)}>
									View
								</Button>
								<Button variant="outline" size="sm" onclick={() => openEdit(object)}>
									Edit
								</Button>
								<Button
									variant="destructive"
									size="sm"
									onclick={() => openDelete(object)}
								>
									Delete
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

<Dialog.Root bind:open={viewOpen}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>{viewSlug}</Dialog.Title>
			<Dialog.Description>
				{viewVariant ? `${viewVariant}. ` : ''}Sealed ciphertext, base64-encoded.
			</Dialog.Description>
		</Dialog.Header>
		<div class="space-y-4">
			{#if viewError}
				<div class="flex flex-wrap items-center gap-3 rounded-md border border-error p-3">
					<div role="alert" class="min-w-0 flex-1">
						<p class="m-0 font-bold">Couldn’t load the sealed value.</p>
						<p class="m-0 text-sm text-text-muted">{viewError}</p>
					</div>
					<Button variant="outline" class="min-h-11 compact:min-h-9" onclick={loadViewValue}>Try again</Button>
				</div>
			{:else}
				<Textarea readonly rows={6} value={viewValue} aria-label="Ciphertext (base64)" />
			{/if}
			<div class="space-y-1">
				<p class="font-bold">Used by</p>
				{#if viewUsedBy.length > 0}
					<ConsumerList consumers={viewUsedBy} id="view-consumers" />
				{:else}
					<p>No recorded consumers.</p>
				{/if}
			</div>
		</div>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={consumersOpen}>
	<Dialog.Content>
		{#if consumersObject}
			{@const total = consumersObject.used_by?.length ?? 0}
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

<Dialog.Root bind:open={editOpen}>
	<Dialog.Content scroll={false}>
		<Dialog.Header class="shrink-0 border-b border-border p-4">
			<Dialog.Title>Edit {editSlug}</Dialog.Title>
			{#if editVariant}
				<Dialog.Description>{editVariant}.</Dialog.Description>
			{/if}
		</Dialog.Header>
		<form onsubmit={submitEdit} class="flex min-h-0 flex-1 flex-col">
			<div
				data-testid="edit-dialog-body"
				class="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
			>
				<div class="space-y-1">
					<Label for="edit-value">New value (optional)</Label>
					<Textarea
						id="edit-value"
						class="w-full"
						bind:value={editValue}
						rows={6}
						{...valueFieldAttributes}
					/>
					<p class="text-sm text-text-muted">
						Leave empty to keep the current value. Changing only the id,
						description or tags needs nothing more. Changing consumers makes
						your browser open the value with your own key (a passkey touch)
						and seal it again, which only works for a secret saved with a
						readable copy.
					</p>
					{#if editError}
						<p role="alert" class="text-error">{editError}</p>
					{/if}
				</div>

				<div class="space-y-1">
					<Label for="edit-slug">Id</Label>
					<Input id="edit-slug" class="w-full" bind:value={editNewSlug} required />
					{#if editVariant}
						<p class="text-sm text-text-muted">
							Renaming moves every variant of this name.
						</p>
					{/if}
				</div>

				<div class="space-y-1">
					<Label for="edit-description">Description</Label>
					<Input id="edit-description" class="w-full" bind:value={editDescription} />
				</div>

				<div class="space-y-1">
					<Label for="edit-tags">Tags</Label>
					<Input
						id="edit-tags"
						class="w-full"
						bind:value={editTags}
						oninput={() => (editTagsError = '')}
						aria-invalid={editTagsError ? true : undefined}
						aria-describedby={editTagsError ? 'edit-tags-hint edit-tags-error' : 'edit-tags-hint'}
					/>
					<p id="edit-tags-hint" class="text-sm text-text-muted">
						Optional. Separate with commas, up to {TAGS_MAX_ITEMS}. Lowercase
						letters, numbers and . _ / - only.
					</p>
					{#if editTagsError}
						<p id="edit-tags-error" role="alert" class="text-sm text-error">
							{editTagsError}
						</p>
					{/if}
				</div>

				<div class="space-y-1">
					<Label for="edit-used-by">Used by</Label>
					<ConsumerCombobox
						id="edit-used-by"
						bind:value={editUsedBy}
						bind:entries={editEntries}
					/>
					<p class="text-sm text-text-muted">
						Sealed in your browser with age, to the registered public keys of
						the consumers selected above - never sent in the clear.
					</p>
				</div>

				{#if data.ownerPublicKey}
					<div class="flex items-center gap-2">
						<Checkbox id="edit-keep-readable-copy" bind:checked={editKeepReadableCopy} />
						<Label for="edit-keep-readable-copy">
							Keep a readable copy for yourself
						</Label>
					</div>
				{/if}

				{#if editEffectiveRecipients.length === 0}
					<p role="alert" class="font-bold text-warning">
						Add at least one consumer with a registered public key, or keep a
						readable copy for yourself - a secret sealed to nobody could never
						be decrypted.
					</p>
				{/if}
			</div>

			<Dialog.Footer class="mx-0 mb-0 shrink-0">
				<Dialog.Close class={buttonVariants({ variant: 'outline' })}>
					Cancel
				</Dialog.Close>
				<Button type="submit" disabled={editEffectiveRecipients.length === 0}>
					Save
				</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={deleteOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete {deleteSlug}?</AlertDialog.Title>
			<AlertDialog.Description>
				{deleteVariant ? `${deleteVariant}. ` : ''}This permanently removes the object. Anything still depending on it will start
				failing.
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
