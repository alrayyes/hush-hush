<script lang="ts">
import { Tabs as TabsPrimitive } from 'bits-ui';
import { cn } from '#lib/utils.js';

let {
	ref = $bindable(null),
	class: className,
	...restProps
}: TabsPrimitive.TriggerProps = $props();
</script>

<TabsPrimitive.Trigger
	bind:ref
	data-slot="tabs-trigger"
	class={cn(
		'min-h-11 min-w-11 shrink-0 whitespace-nowrap border-b-2 border-transparent text-muted-foreground hover:border-border hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring data-[state=active]:border-foreground data-[state=active]:font-semibold data-[state=active]:text-foreground',
		className,
	)}
	{...restProps}
/>
