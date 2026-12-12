<script lang="ts">
import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
import { DropdownMenu } from 'bits-ui';
import { buttonVariants } from '#lib/components/ui/button/index.js';

// The actions a secret's row or card keeps out of the way, so Delete isn't
// beside Edit (alrayyes/hush-hush#1244).
let {
	name,
	href,
	onview,
	ondelete,
}: {
	name: string;
	href: string;
	onview: () => void;
	ondelete: () => void;
} = $props();

const item =
	'flex min-h-11 cursor-pointer items-center rounded-md px-3 text-sm text-text no-underline outline-none data-highlighted:bg-border-subtle';
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger
		aria-label="More actions for {name}"
		class={buttonVariants({
			variant: 'outline',
			class: 'min-h-11 compact:min-h-9 min-w-11 compact:min-w-9',
		})}
	>
		<EllipsisIcon aria-hidden="true" />
	</DropdownMenu.Trigger>
	<DropdownMenu.Portal>
		<DropdownMenu.Content
			align="end"
			sideOffset={4}
			class="z-50 min-w-48 rounded-lg border border-border bg-bg p-1 shadow-md"
		>
			<DropdownMenu.Item class={item}>
				{#snippet child({ props })}
					<a {...props} {href}>Open details</a>
				{/snippet}
			</DropdownMenu.Item>
			<DropdownMenu.Item class={item} onSelect={onview}>
				View sealed value
			</DropdownMenu.Item>
			<DropdownMenu.Separator class="my-1 h-px bg-border" />
			<DropdownMenu.Item class="{item} !text-error" onSelect={ondelete}>
				Delete…
			</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Portal>
</DropdownMenu.Root>
