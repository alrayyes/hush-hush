<script lang="ts">
import { formatExact, formatRecent, formatShortDate } from '#lib/datetime.js';
import { now } from '#lib/now.svelte.js';

// A time shown short, with the exact instant one tap or key press away: a
// title tooltip alone reaches neither touch nor keyboard
// (alrayyes/hush-hush#1483). `as` picks the short form: how long ago for a
// recent past, a past date, or the text a caller already formatted (an expiry,
// which keeps its own form).
let {
	iso,
	as = 'recent',
	text,
}: {
	iso: string;
	as?: 'recent' | 'date';
	text?: string;
} = $props();

const short = $derived(
	text ??
		(as === 'date' ? formatShortDate(iso, now()) : formatRecent(iso, now())),
);
const exact = $derived(formatExact(iso));
let open = $state(false);
</script>

<button
	type="button"
	class="relative inline-flex min-h-11 compact:min-h-9 items-center underline decoration-dotted underline-offset-4"
	aria-expanded={open}
	onclick={() => (open = !open)}
>
	<time datetime={iso} title={exact}>{short}</time><span class="sr-only">, show exact time</span>
</button>
{#if open}
	<span data-testid="exact-time" class="block whitespace-normal text-sm text-text-muted">{exact}</span>
{/if}
