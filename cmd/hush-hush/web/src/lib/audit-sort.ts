// Sorting for the audit log. The server orders the whole log by time and pages
// it by cursor; Object, Action and Actor order only the rows loaded, on top of
// that. So the address holds the two apart: `time` is the server's order, and
// `sort` and `order` are the column sort.

import type { AuditLogEntry } from './api';
import { auditActorLabel } from './audit-export';
import type { AuditOrder } from './audit-paging';
import { parseSort, type Sort, type SortValue, withSort } from './table-sort';

export const AUDIT_COLUMNS = ['object', 'action', 'actor'] as const;

export type AuditColumn = (typeof AUDIT_COLUMNS)[number];

export type AuditSort = {
	order: AuditOrder;
	sort: Sort<AuditColumn> | undefined;
};

export function parseAuditSort(
	params: Pick<URLSearchParams, 'get'>,
): AuditSort {
	return {
		order: params.get('time') === 'asc' ? 'asc' : 'desc',
		sort: parseSort(params, AUDIT_COLUMNS),
	};
}

// withAuditSort is a copy of the address's parameters holding this order and
// column sort. Newest first with no column sort is the default and writes
// nothing.
export function withAuditSort(
	current: Pick<URLSearchParams, 'toString'>,
	order: AuditOrder,
	sort: Sort<AuditColumn> | undefined,
): URLSearchParams {
	const params = new URLSearchParams(current.toString());
	params.delete('time');
	params.delete('sort');
	params.delete('order');

	if (order === 'asc') params.set('time', 'asc');

	return sort ? withSort(params, sort) : params;
}

export const AUDIT_SORT_VALUES: Record<
	AuditColumn,
	(entry: AuditLogEntry) => SortValue
> = {
	object: (entry) => entry.object_id,
	action: (entry) => entry.action,
	actor: auditActorLabel,
};
