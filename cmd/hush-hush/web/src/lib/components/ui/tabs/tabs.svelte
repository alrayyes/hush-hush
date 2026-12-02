<script lang="ts">
import { Tabs as TabsPrimitive } from 'bits-ui';
import { cn } from '#lib/utils.js';

// The arrow keys wrap round the ends, as the ARIA tabs pattern has them.
let {
	ref = $bindable(null),
	value = $bindable(''),
	class: className,
	loop = true,
	...restProps
}: TabsPrimitive.RootProps = $props();
</script>

<TabsPrimitive.Root
	bind:ref
	bind:value
	{loop}
	data-slot="tabs"
	class={cn('flex flex-col gap-6', className)}
	{...restProps}
/>
