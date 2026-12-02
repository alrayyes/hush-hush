import { describe, expect, it } from 'vitest';
import type { AuditLogEntry } from './api';
import { AUDIT_SORT_VALUES, parseAuditSort, withAuditSort } from './audit-sort';

// alrayyes/hush-hush#1131: Timestamp is the server's order and covers the whole
// log. Object, Action and Actor order only the rows loaded, over it.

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

	it('ignores a column the loaded rows cannot be sorted by', () => {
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

describe('AUDIT_SORT_VALUES', () => {
	it('sorts an actor by what the table shows for it', () => {
		const entry = { actor_type: 'token', actor_id: 'abc' } as AuditLogEntry;

		expect(AUDIT_SORT_VALUES.actor(entry)).toBe('token:abc');
	});
});
