<script lang="ts">
import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
import type { TokenAction, TokenStatus } from '#lib/api.js';
import { formatDate } from '#lib/datetime.js';
import ExactTime from '#lib/ExactTime.svelte';
import TokenActions from '#lib/TokenActions.svelte';
import {
	atLimit,
	expiryWarning,
	tokenIsDead,
	tokenRemaining,
} from '#lib/tokens.js';

// One token as a card, for the below-md list on the Settings page
// (alrayyes/hush-hush#484). Bearer and consumer tokens share the shape
// apart from the line under the description, so `subtitle` carries the
// owner or the consumer name and the three handlers carry the dialogs.
let {
	token,
	subtitle,
	showId = false,
	onextend,
	onrotate,
	onrevoke,
	onpurge,
}: {
	token: {
		id?: string;
		description: string;
		created_at: string;
		expires_at: string;
		revoked: boolean;
		status?: TokenStatus;
		allowed_actions?: TokenAction[];
		last_used_at?: string;
	};
	subtitle: string;
	// Consumer tokens show their id: two for one consumer and description
	// differ in nothing else a reader can see.
	showId?: boolean;
	onextend: () => void;
	onrotate: () => void;
	onrevoke: () => void;
	onpurge: () => void;
} = $props();

const warning = $derived(expiryWarning(token));
const remaining = $derived(warning ?? tokenRemaining(token));
const badgeClass = $derived(
	tokenIsDead(token)
		? 'border-error text-error'
		: warning
			? 'border-warning text-warning'
			: 'border-border text-text-muted',
);
</script>

<li class="space-y-2 rounded-lg border border-border bg-background p-4">
	<div class="flex items-start justify-between gap-2">
		<span class="min-w-0 break-words font-semibold">{token.description}</span>
		{#if remaining}
			<span
				data-testid="ttl-badge"
				class="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold {badgeClass}"
			>
				{#if warning}
					<TriangleAlertIcon aria-hidden="true" class="size-3.5" />
				{/if}
				{remaining}
			</span>
		{/if}
	</div>
	<p class="m-0 text-sm text-text-muted">{subtitle}</p>
	{#if showId && token.id}
		<p class="m-0 text-xs text-text-muted">
			ID <code data-testid="token-id" class="font-mono select-all">{token.id}</code>
		</p>
	{/if}
	<dl class="m-0 grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1 text-sm">
		<dt class="text-text-muted">Created</dt>
		<dd class="m-0">
			<ExactTime iso={token.created_at} />
		</dd>
		<dt class="text-text-muted">Expires</dt>
		<dd class="m-0">
			<ExactTime iso={token.expires_at} text={formatDate(token.expires_at)} />
		</dd>
		<dt class="text-text-muted">Last used</dt>
		<dd class="m-0">
			{#if token.last_used_at}
				<ExactTime iso={token.last_used_at} />
			{:else}
				never
			{/if}
		</dd>
	</dl>
	{#if atLimit(token)}
		<p data-testid="at-limit" class="m-0 text-sm font-semibold text-warning">
			At its limit. Rotate it before {formatDate(token.expires_at)}.
		</p>
	{/if}
	<div class="flex flex-wrap gap-3">
		<TokenActions
			token={{ ...token, consumer: showId ? subtitle : undefined }}
			{onextend} {onrotate} {onrevoke} {onpurge} />
	</div>
</li>
