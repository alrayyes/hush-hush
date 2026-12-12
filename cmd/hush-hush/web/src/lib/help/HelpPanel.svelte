<script lang="ts">
import XIcon from '@lucide/svelte/icons/x';
import ClearableInput from '#lib/ClearableInput.svelte';
import { Button } from '#lib/components/ui/button/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { page } from '$app/state';
import ArticleText from './ArticleText.svelte';
import { article, articles, pageArticle } from './articles.js';
import { help } from './help.svelte.js';
import { marked, search } from './search.js';

const current = $derived(pageArticle(page.url.pathname));
const shown = $derived(help.article ? article(help.article) : undefined);
const searching = $derived(help.query.trim() !== '');
const hits = $derived(search(help.query, current));
let searchBox: HTMLElement | undefined = $state();

function show(id: string | null) {
	help.article = id;
	help.query = '';
}

// "/" jumps to the search box from anywhere else in the panel.
function onkeydown(event: KeyboardEvent) {
	if (event.key !== '/' || event.target instanceof HTMLInputElement) return;
	event.preventDefault();
	searchBox?.querySelector('input')?.focus();
}
</script>

<Dialog.Root bind:open={help.open}>
	<Dialog.Content
		scroll={false}
		showCloseButton={false}
		class="top-0 right-0 left-auto h-dvh max-h-dvh max-w-full translate-x-0 translate-y-0 rounded-none sm:max-w-105"
		{onkeydown}
	>
		<div class="flex items-center gap-2 border-b border-border px-4 py-2">
			<Dialog.Title class="m-0 mr-auto text-lg">Help</Dialog.Title>
			<Button variant="ghost" class="min-h-11 compact:min-h-9" onclick={() => show(null)}>
				All topics
			</Button>
			<Dialog.Close>
				{#snippet child({ props })}
					<Button variant="ghost" class="min-h-11 min-w-11" aria-label="Close help" {...props}>
						<XIcon aria-hidden="true" />
					</Button>
				{/snippet}
			</Dialog.Close>
		</div>
		<div class="px-4 pt-3" bind:this={searchBox}>
			<ClearableInput
				aria-label="Search help"
				placeholder="Search help"
				bind:value={help.query}
			/>
		</div>
		<div class="min-h-0 flex-1 overflow-y-auto p-4 text-sm leading-6">
			{#if searching}
				<p role="status" class="m-0 text-text-muted">
					{hits.length === 1 ? '1 result' : `${hits.length} results`}
				</p>
				<ul class="m-0 list-none p-0">
					{#each hits as hit (hit.article.id)}
						<li class="border-b border-border py-3">
							<button
								type="button"
								class="min-h-11 cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-accent compact:min-h-0"
								onclick={() => show(hit.article.id)}
							>
								{hit.article.title}
							</button>
							{#if hit.article.id === current}
								<span class="ml-2 rounded-full border border-accent px-2 text-xs text-accent">
									This page
								</span>
							{/if}
							<p class="m-0">
								{#each marked(hit.snippet, help.query) as part, i (i)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
							</p>
						</li>
					{/each}
				</ul>
			{:else if shown}
				<article class="space-y-3">
					<h3 class="m-0 text-base">{shown.title}</h3>
					{#each shown.blocks as block, i (i)}
						{#if 'h' in block}
							<h4 class="m-0 pt-2 font-semibold">{block.h}</h4>
						{:else if 'p' in block}
							<p class="m-0"><ArticleText text={block.p} /></p>
						{:else if 'warn' in block}
							<p class="m-0 border-l-4 border-warning pl-3">
								<ArticleText text={block.warn} />
							</p>
						{:else}
							<ol class="m-0 list-decimal pl-5">
								{#each block.ol as item (item)}
									<li><ArticleText text={item} /></li>
								{/each}
							</ol>
						{/if}
					{/each}
				</article>
			{:else}
				<ul class="m-0 list-none p-0">
					{#each articles as topic (topic.id)}
						<li>
							<button
								type="button"
								class="min-h-11 w-full cursor-pointer border-0 bg-transparent p-0 text-left text-accent compact:min-h-9"
								onclick={() => show(topic.id)}
							>
								{topic.title}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
