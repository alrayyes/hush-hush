<script lang="ts">
import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
import ArrowUpDownIcon from '@lucide/svelte/icons/arrow-up-down';
import type { SortOrder } from '#lib/table-sort.js';

// A column header that sorts its table. `order` is set on the column the table
// is sorted by and on no other, so only that one carries aria-sort
// (https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/).
let {
	label,
	order,
	onsort,
}: {
	label: string;
	order: SortOrder | undefined;
	onsort: () => void;
} = $props();

const ariaSort = $derived(
	order === undefined
		? undefined
		: order === 'asc'
			? 'ascending'
			: 'descending',
);
const Icon = $derived(
	order === undefined
		? ArrowUpDownIcon
		: order === 'asc'
			? ArrowUpIcon
			: ArrowDownIcon,
);
</script>

<th scope="col" class="px-3 py-3 xl:px-4" aria-sort={ariaSort}>
	<button
		type="button"
		class="inline-flex min-h-11 min-w-11 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-semibold text-inherit underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
		onclick={onsort}
	>
		{label}
		<Icon aria-hidden="true" class="size-4" />
	</button>
</th>
