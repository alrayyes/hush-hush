// Sorting for the audit log. The server sorts the whole log and pages it by
// cursor, by time or by the Object, Action or Actor column. The address holds
// the two apart: `time` is the time order, and `sort` and `order` are the
// column sort.

import type { AuditLogQuery } from './api';
import type { AuditOrder } from './audit-paging';
import { parseSort, type Sort, withSort } from './table-sort';

export const AUDIT_COLUMNS = ['object', 'action', 'actor'] as const;

export type AuditColumn = (typeof AUDIT_COLUMNS)[number];

const SERVER_COLUMNS: Record<
	AuditColumn,
	NonNullable<AuditLogQuery['sort']>
> = { object: 'object_id', action: 'action', actor: 'actor' };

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

// auditSortQuery is what GET /audit-log is asked for. A column sort replaces
// the time order, whose value the page keeps for when the sort comes off.
export function auditSortQuery(
	order: AuditOrder,
	sort: Sort<AuditColumn> | undefined,
): Pick<AuditLogQuery, 'sort' | 'order'> {
	if (sort === undefined) return { order };

	return { sort: SERVER_COLUMNS[sort.column], order: sort.order };
}
