import { redirect } from '@sveltejs/kit';
import {
	listConsumerDirectory,
	listConsumersPage,
	listConsumerTokens,
} from '#lib/api.js';
import {
	CONSUMERS_PAGE_SIZE,
	consumersHref,
	parseConsumersQuery,
} from '#lib/consumers.js';
import { clampPage, slicePage } from '#lib/pageMath.js';
import { sortRows } from '#lib/table-sort.js';
import type { PageLoad } from './$types';

// app:consumers is invalidated after a secret create adds a new
// consumer via ConsumerCombobox, so a visitor who's already on this page
// sees it appear without a manual reload.
export const load: PageLoad = async ({ depends, url, parent, untrack }) => {
	// The (app) layout's sign-in check has to pass before anything is asked for.
	// Untracked: Sign out reruns that check, and must not rerun this with it.
	await untrack(() => parent());
	depends('app:consumers');

	const { page, q, sort } = parseConsumersQuery(url);
	// The server pages by name, so any chosen order needs every consumer that
	// matches, sorted and cut into pages here.
	const [found, consumerTokens, unfiltered] = await Promise.all([
		sort
			? listConsumerDirectory(q || undefined).then((all) => ({
					consumers: all,
					total: all.length,
				}))
			: listConsumersPage({
					q: q || undefined,
					page,
					page_size: CONSUMERS_PAGE_SIZE,
				}),
		listConsumerTokens(),
		// How many there are in all, for "12 of 71". Only a filter narrows what
		// was just read.
		q
			? listConsumersPage({ page: 1, page_size: 1 }).then((all) => all.total)
			: undefined,
	]);

	// A page past the end (an old bookmark, or consumers deleted since) goes to
	// the last page that has rows, not an empty table under a pager.
	const last = clampPage(page, found.total, CONSUMERS_PAGE_SIZE);
	if (last !== page) {
		redirect(307, consumersHref(last, q, sort));
	}

	// GET /consumer-tokens has no per-consumer filter to ask for a count
	// from directly (design.md's "Counting lives in consumers/+page.ts"
	// decision), so it's reduced here rather than in the component.
	const tokenCounts = new Map<string, number>();
	for (const token of consumerTokens) {
		tokenCounts.set(token.consumer, (tokenCounts.get(token.consumer) ?? 0) + 1);
	}

	const consumers = sort
		? slicePage(
				sortRows(found.consumers, sort, {
					consumer: (c) => c.name,
					secrets: (c) => c.secret_count,
					tokens: (c) => tokenCounts.get(c.name) ?? 0,
				}),
				page,
				CONSUMERS_PAGE_SIZE,
			)
		: found.consumers;

	return {
		consumers,
		total: found.total,
		allTotal: unfiltered ?? found.total,
		page,
		q,
		sort,
		tokenCounts,
	};
};
