<script lang="ts">
import { openHelp } from './help.svelte.js';

let { article, term }: { article: string; term: string } = $props();
</script>

<button
	type="button"
	class="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-accent underline"
	aria-haspopup="dialog"
	onclick={() => openHelp(article)}
>
	Learn more<span class="sr-only"> about {term}</span>
</button>
