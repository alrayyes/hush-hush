<script lang="ts">
import { ApiError, getObjectValue, type ObjectMetadata } from '#lib/api.js';
import ConsumerList from '#lib/ConsumerList.svelte';
import { Button } from '#lib/components/ui/button/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { Textarea } from '#lib/components/ui/textarea/index.js';

// One variant's sealed value and consumers, shared by the overview and the
// secret's own page. The value is read when the dialog opens.
function apiErrorMessage(err: unknown, fallback: string): string {
	return err instanceof ApiError ? err.message : fallback;
}

let viewOpen = $state(false);
let viewSlug = $state('');
let viewId = '';
let viewVariant = $state('');
let viewValue = $state('');
let viewUsedBy: string[] = $state([]);
let viewError = $state('');

export async function open(object: ObjectMetadata, label: string) {
	viewSlug = object.slug;
	viewVariant = label;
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
</script>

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
