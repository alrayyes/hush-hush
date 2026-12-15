<script lang="ts">
import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
import { DropdownMenu } from 'bits-ui';
import type { TokenAction } from '#lib/api.js';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import { atLimit } from '#lib/tokens.js';

// What a token's row or card lets you do (alrayyes/hush-hush#1353). Extend is
// the everyday action, so it's the visible button. Rotate and Revoke wait in
// the "..." menu, except at the limit, where Rotate is the only way on and
// sits beside the note. The server decides which actions exist; this only
// lays them out.
let {
	token,
	size = 'default',
	onextend,
	onrotate,
	onrevoke,
	onpurge,
}: {
	token: {
		description: string;
		consumer?: string;
		status?: string;
		allowed_actions?: TokenAction[];
	};
	size?: 'default' | 'sm';
	onextend: () => void;
	onrotate: () => void;
	onrevoke: () => void;
	onpurge: () => void;
} = $props();

// Two consumers can hold tokens with the same description, so a consumer
// token's buttons name the consumer too.
const label = $derived(
	token.consumer
		? `${token.description} for ${token.consumer}`
		: token.description,
);
const can = (action: TokenAction) => token.allowed_actions?.includes(action);
const rotateVisible = $derived(atLimit(token));
const menuHasRotate = $derived(can('rotate') && !rotateVisible);
const hasMenu = $derived(menuHasRotate || can('revoke'));
const target = 'min-h-11 compact:min-h-9 min-w-11 compact:min-w-9';
const item =
	'flex min-h-11 cursor-pointer items-center rounded-md px-3 text-sm text-text no-underline outline-none data-highlighted:bg-border-subtle';
</script>

{#if can('extend')}
	<Button variant="outline" {size} class={target} aria-label="Extend {label}" onclick={onextend}>
		Extend
	</Button>
{/if}
{#if rotateVisible}
	<Button variant="outline" {size} class={target} aria-label="Rotate {label}" onclick={onrotate}>
		Rotate
	</Button>
{/if}
{#if hasMenu}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger
			aria-label="More actions for {label}"
			class={buttonVariants({ variant: 'outline', size, class: target })}
		>
			<EllipsisIcon aria-hidden="true" />
		</DropdownMenu.Trigger>
		<DropdownMenu.Portal>
			<DropdownMenu.Content
				align="end"
				sideOffset={4}
				class="z-50 min-w-48 rounded-lg border border-border bg-bg p-1 shadow-md"
			>
				{#if menuHasRotate}
					<DropdownMenu.Item class={item} onSelect={onrotate}>Rotate</DropdownMenu.Item>
				{/if}
				{#if can('revoke')}
					<DropdownMenu.Item class="{item} !text-error" onSelect={onrevoke}>Revoke</DropdownMenu.Item>
				{/if}
			</DropdownMenu.Content>
		</DropdownMenu.Portal>
	</DropdownMenu.Root>
{/if}
{#if can('purge')}
	<Button variant="destructive" {size} class={target} onclick={onpurge}>Delete permanently</Button>
{/if}
