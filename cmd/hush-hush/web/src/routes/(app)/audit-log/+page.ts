import { queryAuditLogFilterOptions, queryAuditLogPage } from '#lib/api.js';
import { splitPage } from '#lib/audit-paging.js';
import { auditSortQuery, parseAuditSort } from '#lib/audit-sort.js';
import { AUDIT_SIZES, parsePageSize } from '#lib/pageSize.js';
import type { PageLoad } from './$types';

const NO_FILTER_OPTIONS = { object_ids: [], actors: [], callers: [] };

export const load: PageLoad = async ({ url, parent, untrack }) => {
	// The (app) layout's sign-in check has to pass before anything is asked for.
	// Untracked: Sign out reruns that check, and must not rerun this with it.
	await untrack(() => parent());
	const size = parsePageSize(url.searchParams, AUDIT_SIZES);
	const { order, sort } = parseAuditSort(url.searchParams);

	// One row more than a page, to learn whether an older page exists.
	const [{ entries: rows, total }, filterOptions] = await Promise.all([
		queryAuditLogPage({ ...auditSortQuery(order, sort), limit: size + 1 }),
		// The menus are a convenience over the log: without them the entries
		// still read and the filters still work as free choices from the URL,
		// so a failure here must not take the whole page down
		// (alrayyes/hush-hush#1130).
		queryAuditLogFilterOptions().catch(() => NO_FILTER_OPTIONS),
	]);
	const { entries, hasMore } = splitPage(rows, size);

	return { entries, total, hasMore, size, order, sort, filterOptions };
};
