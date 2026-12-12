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

export function open(object: ObjectMetadata, label: string) {
	deleteSlug = object.slug;
	deleteId = object.id;
	deleteVariant = label;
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
