<script lang="ts">
import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
import type { TokenStatus } from '#lib/api.js';
import { formatDate } from '#lib/datetime.js';
import ExactTime from '#lib/ExactTime.svelte';
import {
	atLimit,
	expiryWarning,
	tokenIsDead,
	tokenRemaining,
} from '#lib/tokens.js';

// What the Expires cell of both token tables holds. A token near its expiry
// leads with the warning, icon and words as well as colour (#1251). The cards
// show the same as a badge (TokenCard.svelte), and e2e/layout-parity.ts fails
// if they drift (alrayyes/hush-hush#577).
let {
	token,
}: {
	token: {
		status?: TokenStatus;
		expires_at: string;
		allowed_actions?: string[];
	};
} = $props();

const warning = $derived(expiryWarning(token));
const remaining = $derived(warning ? '' : tokenRemaining(token));
</script>

{#if warning}
	<!-- Wraps below xl, or the consumer table runs sideways at 768px. -->
	<span class="block whitespace-normal font-semibold text-warning xl:whitespace-nowrap">
		<TriangleAlertIcon aria-hidden="true" class="inline size-4 align-text-bottom" />
		{warning}
	</span>
{/if}
<div class={warning ? 'text-sm text-text-muted' : ''}>
	<ExactTime iso={token.expires_at} text={formatDate(token.expires_at)} />
</div>
{#if remaining}
	<span class="block text-sm {tokenIsDead(token) ? 'text-error' : 'text-text-muted'}">
		{remaining}
	</span>
{/if}
{#if atLimit(token)}
	<span data-testid="at-limit" class="block text-sm text-warning">At its limit</span>
{/if}
