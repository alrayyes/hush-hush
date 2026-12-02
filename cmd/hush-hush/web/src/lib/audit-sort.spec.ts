import { describe, expect, it } from 'vitest';
import { auditSortQuery, parseAuditSort, withAuditSort } from './audit-sort';

// alrayyes/hush-hush#1145: the server sorts the whole log, by time or by the
// Object, Action or Actor column.

const params = (query: string) => new URLSearchParams(query);

describe('parseAuditSort', () => {
	it('is newest first with nothing sorted over it by default', () => {
		expect(parseAuditSort(params(''))).toEqual({
			order: 'desc',
			sort: undefined,
		});
	});

	it("reads the server's order and a column sort apart", () => {
		expect(parseAuditSort(params('time=asc&sort=actor&order=desc'))).toEqual({
			order: 'asc',
			sort: { column: 'actor', order: 'desc' },
		});
	});

	it('ignores a column the log cannot be sorted by', () => {
		expect(parseAuditSort(params('sort=ip&time=sideways'))).toEqual({
			order: 'desc',
			sort: undefined,
		});
	});
});

describe('withAuditSort', () => {
	it('writes only what differs from the default, and keeps the rest', () => {
		const written = withAuditSort(params('size=50'), 'asc', {
			column: 'object',
			order: 'asc',
		});

		expect(written.toString()).toBe('size=50&time=asc&sort=object');
	});

	it('takes the sort out again', () => {
		const written = withAuditSort(
			params('time=asc&sort=object&order=desc&size=50'),
			'desc',
			undefined,
		);

		expect(written.toString()).toBe('size=50');
	});
});

describe('auditSortQuery', () => {
	it('asks for the time order when no column is sorted', () => {
		expect(auditSortQuery('asc', undefined)).toEqual({ order: 'asc' });
	});

	it('asks for the column and its direction, over the time order', () => {
		expect(auditSortQuery('asc', { column: 'object', order: 'desc' })).toEqual({
			sort: 'object_id',
			order: 'desc',
		});
		expect(auditSortQuery('desc', { column: 'actor', order: 'asc' })).toEqual({
			sort: 'actor',
			order: 'asc',
		});
		expect(auditSortQuery('desc', { column: 'action', order: 'asc' })).toEqual({
			sort: 'action',
			order: 'asc',
		});
	});
});
