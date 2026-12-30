<script lang="ts">
import { onDestroy, tick } from 'svelte';
import BackLink from '#lib/BackLink.svelte';
import {
	type ChangelogEntry,
	imageTag,
	isDependencyBump,
	parseChangelog,
	releasesUrl,
	releaseUrl,
} from '#lib/changelog.js';
import { createCopier } from '#lib/clipboard.js';
import { Button } from '#lib/components/ui/button/index.js';
import { formatShortDate } from '#lib/datetime.js';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();

const PAGE = 20;

const releases = $derived(
	(data.changelog ? parseChangelog(data.changelog) : []).map((release) => ({
		...release,
		changes: release.entries.filter((e) => !isDependencyBump(e)),
		bumps: release.entries.filter(isDependencyBump),
	})),
);

let shown = $state(PAGE);
const visible = $derived(releases.slice(0, shown));
const remaining = $derived(releases.length - visible.length);

// Releases under their date, newest first. The list is already in that
// order, so a day is a run of neighbours.
const days = $derived(
	visible.reduce<{ date: string; releases: typeof visible }[]>(
		(acc, release) => {
			const last = acc.at(-1);
			if (last?.date === release.date) last.releases.push(release);
			else acc.push({ date: release.date, releases: [release] });

			return acc;
		},
		[],
	),
);

// The type is always a word; colour only backs it up.
function typeClass(badge: string): string {
	if (badge === 'FEATURE') return 'text-accent';
	if (badge === 'SECURITY' || badge === 'BREAKING') return 'text-error';

	return 'text-text-muted';
}

// Focus lands on the first release that was not there before, so a keyboard
// user carries on reading where the old list ended.
async function showOlder() {
	const first = releases[visible.length]?.version;
	shown += PAGE;
	await tick();
	if (first) document.getElementById(`release-${first}`)?.focus();
}

// Which release's copy button is showing "Copied", and the timer that
// reverts it. One slot, so a newer copy replaces an older one.
let copiedVersion: string | null = $state(null);
const copier = createCopier<string>((version) => (copiedVersion = version));
onDestroy(copier.dispose);
</script>

<svelte:head>
	<title>Changelog - hush-hush</title>
</svelte:head>

{#snippet entryList(entries: ChangelogEntry[])}
	<ul class="m-0 list-none space-y-2 p-0">
		{#each entries as entry, i (i)}
			<!-- Inline, so an issue link sits after the sentence, not on a row of its own. -->
			<li class="break-words text-sm">
				<span
					data-testid="entry-badge"
					class="mr-1 text-xs font-semibold {typeClass(entry.badge)}">{entry.badge}</span
				>
				<span>{entry.text}</span>
				{#each entry.refs as ref (ref.url)}
					{' '}<a href={ref.url} rel="noreferrer" class="text-xs">{ref.label}</a>
				{/each}
				{#if entry.scope}
					<code class="hidden font-mono text-xs break-all sm:inline">{entry.scope}</code>
				{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<main class="mx-auto my-8 max-w-280 px-4">
	<BackLink />
	<h1>Changelog</h1>
	{#if releases.length > 0}
		{#each days as day (day.date)}
			<section class="mb-6">
				<h2 class="m-0 mb-2 text-base font-semibold">
					<time datetime={day.date}>{formatShortDate(day.date, new Date(), { timeZone: 'UTC' })}</time>
				</h2>
				<div class="space-y-3">
					{#each day.releases as release (release.version)}
						<article
							aria-labelledby="release-{release.version}"
							class="space-y-2 border-t border-border pt-3"
						>
							<div class="flex flex-wrap items-center justify-between gap-2">
								<div class="flex flex-wrap items-baseline gap-2">
									<h3 id="release-{release.version}" tabindex="-1" class="m-0 font-mono text-base font-semibold">
										<a
											href={releaseUrl(release.version)}
											rel="noopener noreferrer"
											aria-label="v{release.version}, release page on GitHub"
											class="inline-flex min-h-11 compact:min-h-9 items-center"
											>v{release.version}</a
										>
									</h3>
									{#if release.version === data.version}
										<span class="text-xs font-semibold text-accent">Running now</span>
									{/if}
								</div>
								<Button
									variant="ghost"
									class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9 text-text-muted"
									title={imageTag(release.version)}
									aria-label={copiedVersion === release.version
										? `Copied image tag for ${release.version}`
										: `Copy image tag for ${release.version}`}
									onclick={() => copier.copy(release.version, imageTag(release.version))}
								>
									{copiedVersion === release.version ? 'Copied' : 'Copy image tag'}
								</Button>
							</div>
							{#if release.changes.length > 0}
								{@render entryList(release.changes)}
							{/if}
							{#if release.bumps.length > 0}
								<details>
									<summary class="min-h-11 compact:min-h-9 cursor-pointer content-center text-sm text-text-muted">
										Dependency updates{release.changes.length === 0 ? ' only' : ''} ({release.bumps.length})
									</summary>
									{@render entryList(release.bumps)}
								</details>
							{/if}
						</article>
					{/each}
				</div>
			</section>
		{/each}
		<div class="flex flex-wrap items-center gap-3">
			<p role="status" class="m-0 text-sm text-text-muted">
				Showing {visible.length} of {releases.length} releases
			</p>
			{#if remaining > 0}
				<Button
					variant="outline"
					class="min-h-11 compact:min-h-9"
					onclick={showOlder}>Show {Math.min(PAGE, remaining)} older</Button
				>
			{/if}
			<a href={releasesUrl()} rel="noopener noreferrer" class="inline-flex min-h-11 compact:min-h-9 items-center text-sm">All releases on GitHub</a>
		</div>
	{:else}
		<p>No changelog available.</p>
	{/if}
</main>
