<script lang="ts">
import { Tabs as TabsPrimitive } from 'bits-ui';
import { cn } from '#lib/utils.js';

let {
	ref = $bindable(null),
	class: className,
	...restProps
}: TabsPrimitive.ListProps = $props();
</script>

<TabsPrimitive.List
	bind:ref
	data-slot="tabs-list"
	class={cn('flex gap-x-4 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-border)] sm:gap-x-6', className)}
	{...restProps}
/>
