<script lang="ts">
// A quick navigation shows nothing: a bar that flashes reads as a glitch.
// Past 300 ms the old page sits still, so something has to move (#1252).
let { active }: { active: boolean } = $props();

const DELAY_MS = 300;
let waited = $state(false);

$effect(() => {
	if (!active) return;

	const timer = setTimeout(() => {
		waited = true;
	}, DELAY_MS);

	return () => {
		clearTimeout(timer);
		waited = false;
	};
});
</script>

{#if active && waited}
	<div
		role="progressbar"
		aria-label="Loading page"
		class="fixed inset-x-0 top-0 z-[60] h-1 animate-pulse bg-accent motion-reduce:animate-none"
	></div>
{/if}
