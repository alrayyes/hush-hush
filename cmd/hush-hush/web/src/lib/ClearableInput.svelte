<script lang="ts">
import SearchIcon from '@lucide/svelte/icons/search';
import XIcon from '@lucide/svelte/icons/x';
import type { ComponentProps } from 'svelte';
import { Input } from '#lib/components/ui/input/index.js';
import { cn } from '#lib/utils.js';

// A text filter with its own clear button. Only some browsers give a search
// field one, so theirs is hidden and this one shows in all of them (#1246).
let {
	value = $bindable(''),
	class: className,
	wrapperClass,
	onclear,
	...rest
}: Omit<ComponentProps<typeof Input>, 'value' | 'type' | 'files' | 'ref'> & {
	value?: string;
	wrapperClass?: string;
	onclear?: () => void;
} = $props();

let input: HTMLInputElement | null = $state(null);

function clear() {
	value = '';
	input?.focus();
	onclear?.();
}
</script>

<div class={cn('relative', wrapperClass)}>
	<SearchIcon
		aria-hidden="true"
		class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-muted"
	/>
	<Input
		{...rest}
		type="search"
		class={cn(
			'h-11 compact:h-9 w-full pr-11 pl-9 [&::-webkit-search-cancel-button]:appearance-none',
			className,
		)}
		bind:ref={input}
		bind:value
	/>
	{#if value}
		<!-- Keeps focus in the field, so pressing this doesn't first fire its
			change event with the text about to be dropped. -->
		<button
			type="button"
			class="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-md text-text-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
			aria-label="Clear filter"
			onmousedown={(event) => event.preventDefault()}
			onclick={clear}
		>
			<XIcon aria-hidden="true" class="size-4" />
		</button>
	{/if}
</div>
