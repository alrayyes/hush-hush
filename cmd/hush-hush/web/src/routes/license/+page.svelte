<script lang="ts">
import { Card, CardContent } from '#lib/components/ui/card/index.js';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>Licence - hush-hush</title>
</svelte:head>

<main class="mx-auto my-8 max-w-180 px-4">
	<h1>Licence</h1>
	{#if data.license}
		<Card>
			<CardContent>
				<pre class="font-mono text-[0.6875rem] leading-relaxed whitespace-pre-wrap break-words sm:text-[0.8125rem]">{data.license}</pre>
			</CardContent>
		</Card>
	{:else}
		<p>No licence text available.</p>
	{/if}
</main>
