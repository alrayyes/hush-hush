<script lang="ts">
import {
	ApiError,
	type ConsumerEntry,
	getObjectValue,
	type ObjectMetadata,
	patchObject,
	updateObject,
} from '#lib/api.js';
import { TAGS_MAX_ITEMS } from '#lib/api-limits.js';
import ConsumerCombobox from '#lib/ConsumerCombobox.svelte';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import { Checkbox } from '#lib/components/ui/checkbox/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { Input } from '#lib/components/ui/input/index.js';
import { Label } from '#lib/components/ui/label/index.js';
import { Textarea } from '#lib/components/ui/textarea/index.js';
import { recoverEscrowedIdentity } from '#lib/identity.js';
import { detailChanges, needsReseal } from '#lib/object-details.js';
import { resealValue, resolveRecipients, sealValue } from '#lib/sealing.js';
import { formatTags, parseTags, validateTags } from '#lib/tags.js';
import { normalizeValue, valueFieldAttributes } from '#lib/value-field.js';

// The dialog that edits one secret, shared by the overview and the secret's
// own page. onsaved gets the name and id as saved, which a rename changes.
let {
	ownerPublicKey,
	onsaved,
}: {
	ownerPublicKey: string | undefined;
	onsaved: (slug: string, id: string) => Promise<void>;
} = $props();

function apiErrorMessage(err: unknown, fallback: string): string {
	return err instanceof ApiError ? err.message : fallback;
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
// Whether "Replace the value" is unfolded: closed every time the dialog opens.
let editValueOpen = $state(false);

const editRecipients = $derived(resolveRecipients(editUsedBy, editEntries));
// No new value typed: the stored one is opened in the browser with the
// owner's own key and sealed again, so the owner key is always a
// recipient, whatever the checkbox says.
const editResealing = $derived(normalizeValue(editValue) === '');
const editEffectiveRecipients = $derived(
	(editKeepReadableCopy || editResealing) && ownerPublicKey
		? [...editRecipients.recipients, ownerPublicKey]
		: editRecipients.recipients,
);

// Opens the dialog on one variant. label says which, when the name holds
// several.
export function open(object: ObjectMetadata, label: string) {
	editSlug = object.slug;
	editId = object.id;
	editVariant = label;
	editValue = '';
	// Copied, not the same array reference data.objects holds - the
	// combobox mutates this in place as the user picks/adds consumers,
	// and canceling shouldn't leave that mutation sitting on data the
	// server never actually received.
	editUsedBy = [...(object.used_by ?? [])];
	editKeepReadableCopy = false;
	editValueOpen = false;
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
		editValueOpen = true;
		return undefined;
	}

	const stored = await getObjectValue(editSlug, editId);
	try {
		return await resealValue(stored, identity, editEffectiveRecipients);
	} catch {
		editError =
			"This secret has no readable copy, so it can't be re-sealed without its value. Type the value.";
		editValueOpen = true;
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
		await onsaved(changes?.slug ?? editSlug, editId);
	} catch (err) {
		editError = apiErrorMessage(err, 'Failed to update the secret.');
	}
}
</script>

<Dialog.Root bind:open={editOpen}>
	<Dialog.Content scroll={false} class="sm:max-w-140">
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
					<Label for="edit-slug">Name</Label>
					<Input id="edit-slug" class="w-full" bind:value={editNewSlug} required />
					{#if editVariant}
						<p class="text-sm text-text-muted">
							Renaming moves every variant of this name.
						</p>
					{/if}
				</div>

				<div class="space-y-1">
					<Label for="edit-description">Description</Label>
					<Textarea id="edit-description" class="w-full" rows={2} bind:value={editDescription} />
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
						Changing consumers re-seals the value and may ask for your passkey.
					</p>
				</div>

				<details
					bind:open={editValueOpen}
					class="rounded-lg border border-border px-3"
				>
					<summary class="min-h-11 cursor-pointer py-3 compact:min-h-9 compact:py-2">
						Replace the value
						<span class="text-text-muted">
							{#if normalizeValue(editValue) === ''}
								(seals a new one in your browser; leave empty to keep the current
								value)
							{:else}
								(A new value will be saved.)
							{/if}
						</span>
					</summary>
					<div class="space-y-3 pb-3">
						<div class="space-y-1">
							<Label for="edit-value">New value (optional)</Label>
							<Textarea
								id="edit-value"
								class="w-full"
								bind:value={editValue}
								rows={4}
								{...valueFieldAttributes}
							/>
						</div>
					</div>
				</details>

				{#if ownerPublicKey}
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

			<!-- Outside the scrolling body, so a failed save is always in sight. -->
			{#if editError}
				<p role="alert" class="shrink-0 px-4 py-2 text-error">{editError}</p>
			{/if}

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
