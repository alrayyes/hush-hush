<script lang="ts">
import { ApiError, deleteObject, type ObjectMetadata } from '#lib/api.js';
import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';

// The confirmation before one secret is deleted, shared by the overview and
// the secret's own page.
let { ondeleted }: { ondeleted: () => Promise<void> } = $props();

function apiErrorMessage(err: unknown, fallback: string): string {
	return err instanceof ApiError ? err.message : fallback;
}

let deleteOpen = $state(false);
let deleteSlug = $state('');
let deleteId = $state('');
let deleteVariant = $state('');
let deleteError = $state('');
let consumers = $state<string[]>([]);

// A few names and a count, so a hundred consumers stay one sentence.
const NAMED = 3;
const names = $derived.by(() => {
	const more = consumers.length - NAMED;
	const parts = consumers.slice(0, NAMED);
	if (more > 0) parts.push(`${more} more`);
	return new Intl.ListFormat('en-GB').format(parts);
});
const what = $derived(deleteVariant ? 'variant' : 'secret');

export function open(object: ObjectMetadata, label: string) {
	deleteSlug = object.slug;
	deleteId = object.id;
	deleteVariant = label;
	consumers = object.used_by ?? [];
	deleteError = '';
	deleteOpen = true;
}

async function confirmDelete() {
	deleteError = '';

	try {
		await deleteObject(deleteSlug, deleteId);
		deleteOpen = false;
		await ondeleted();
	} catch (err) {
		deleteError = apiErrorMessage(err, 'Failed to delete the secret.');
	}
}
</script>

<AlertDialog.Root bind:open={deleteOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete {deleteSlug}?</AlertDialog.Title>
			<AlertDialog.Description>
				{#if consumers.length === 0}
					No consumer is listed for this {what}.
				{:else if consumers.length === 1}
					<strong class="break-all">{names}</strong> uses this {what}. It’ll start failing
					the next time it fetches it.
				{:else}
					<strong class="break-all">{names}</strong> use this {what}. They’ll start failing
					the next time they fetch it.
				{/if}
			</AlertDialog.Description>
			<p class="text-sm text-text-muted">This can’t be undone.</p>
		</AlertDialog.Header>
		{#if deleteError}
			<p role="alert" class="text-error">{deleteError}</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" onclick={confirmDelete}>
				Delete {what}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
