<script lang="ts">
import XIcon from '@lucide/svelte/icons/x';
import { Button } from '#lib/components/ui/button/index.js';

// The line above a list (#1246): how many it holds, each active filter as a
// removable chip, and one press that takes them all off. It shows whether or
// not there's a pager below.
export type FilterChip = {
	label: string;
	// The accessible name of the chip's remove button.
	remove: string;
	onremove: () => void;
};

let {
	summary,
	chips = [],
	onclearall,
}: {
	summary: string;
	chips?: FilterChip[];
	// Set only while a filter is on.
	onclearall?: () => void;
} = $props();
</script>

<div class="mb-3 flex flex-wrap items-center gap-2 text-sm">
	<p role="status" class="m-0 font-semibold">{summary}</p>
	{#if chips.length > 0}
		<ul class="m-0 flex list-none flex-wrap gap-2 p-0">
			{#each chips as chip (chip.remove)}
				<li class="flex min-h-8 items-center gap-1 rounded-full border border-border py-0.5 pr-1 pl-3">
					<span class="break-all">{chip.label}</span>
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						class="rounded-full"
						aria-label={chip.remove}
						onclick={chip.onremove}
					>
						<XIcon aria-hidden="true" />
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if onclearall}
		<Button type="button" variant="link" class="min-h-11 compact:min-h-9 px-1" onclick={onclearall}>
			Clear all
		</Button>
	{/if}
</div>
