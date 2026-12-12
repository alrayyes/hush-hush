<script lang="ts">
// The two marks the help text uses: **bold** and `code`.
let { text }: { text: string } = $props();
const parts = $derived(text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g));
</script>

{#each parts as part, i (i)}{#if part.startsWith('**')}<strong>{part.slice(2, -2)}</strong>{:else if part.startsWith('`')}<code class="font-mono break-words">{part.slice(1, -1)}</code>{:else}{part}{/if}{/each}
