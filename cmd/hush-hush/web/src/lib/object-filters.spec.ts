import { describe, expect, it } from 'vitest';
import type { ObjectMetadata } from './api';
import {
	hasActiveFilters,
	matchesFilters,
	objectFiltersToSearch,
	parseNarrowing,
	parseObjectFilters,
	parsePage,
	unionObjects,
} from './object-filters';

function object(over: Partial<ObjectMetadata> = {}): ObjectMetadata {
	return {
		id: 'i',
		slug: 's',
		tags: [],
		created_at: '2026-10-05T12:00:00Z',
		updated_at: '2026-10-09T12:00:00Z',
		created_by: { type: 'session', id: 'admin' },
		...over,
	} as ObjectMetadata;
}

describe('parseObjectFilters', () => {
	it('reads repeated used_by, the creator and the two dates', () => {
		const filters = parseObjectFilters(
			new URLSearchParams(
				'used_by=a&used_by=b&created_by=admin&created_since=2026-10-01&updated_since=2026-10-08',
			),
		);

		expect(filters).toEqual({
			usedBy: ['a', 'b'],
			createdBy: 'admin',
			createdSince: '2026-10-01',
			updatedSince: '2026-10-08',
		});
	});

	it('is empty for no parameters, and drops blanks and malformed dates', () => {
		expect(parseObjectFilters(new URLSearchParams())).toEqual({ usedBy: [] });
		expect(
			parseObjectFilters(
				new URLSearchParams('used_by=&created_since=yesterday&created_by='),
			),
		).toEqual({ usedBy: [] });
	});
});

describe('objectFiltersToSearch', () => {
	it('round-trips through parseObjectFilters', () => {
		const filters = {
			usedBy: ['a', 'b c'],
			createdBy: 'token:x',
			createdSince: '2026-10-01',
		};

		expect(
			parseObjectFilters(new URLSearchParams(objectFiltersToSearch(filters))),
		).toEqual(filters);
	});

	it('is empty when nothing is set', () => {
		expect(objectFiltersToSearch({ usedBy: [] })).toBe('');
	});
});

describe('matchesFilters', () => {
	it('matches everything with no filters', () => {
		expect(matchesFilters(object(), { usedBy: [] })).toBe(true);
	});

	it('filters by who created it, using the name the table shows', () => {
		expect(matchesFilters(object(), { usedBy: [], createdBy: 'admin' })).toBe(
			true,
		);
		expect(
			matchesFilters(object(), { usedBy: [], createdBy: 'token:abc' }),
		).toBe(false);
		expect(
			matchesFilters(object({ created_by: undefined }), {
				usedBy: [],
				createdBy: 'admin',
			}),
		).toBe(false);
	});

	it('includes the chosen day itself for created and updated since', () => {
		expect(
			matchesFilters(object(), { usedBy: [], createdSince: '2026-10-05' }),
		).toBe(true);
		expect(
			matchesFilters(object(), { usedBy: [], createdSince: '2026-10-06' }),
		).toBe(false);
		expect(
			matchesFilters(object(), { usedBy: [], updatedSince: '2026-10-09' }),
		).toBe(true);
		expect(
			matchesFilters(object(), { usedBy: [], updatedSince: '2026-10-10' }),
		).toBe(false);
	});

	it('needs every set filter to match', () => {
		expect(
			matchesFilters(object(), {
				usedBy: [],
				createdBy: 'admin',
				createdSince: '2026-10-06',
			}),
		).toBe(false);
	});
});

describe('hasActiveFilters', () => {
	it('is true for any set filter', () => {
		expect(hasActiveFilters({ usedBy: [] })).toBe(false);
		expect(hasActiveFilters({ usedBy: ['a'] })).toBe(true);
		expect(hasActiveFilters({ usedBy: [], createdBy: 'admin' })).toBe(true);
		expect(hasActiveFilters({ usedBy: [], updatedSince: '2026-10-01' })).toBe(
			true,
		);
	});
});

describe('unionObjects', () => {
	it('lists an object used by several chosen consumers once, sorted by slug', () => {
		const a = object({ id: '1', slug: 'a' });
		const b = object({ id: '2', slug: 'b' });
		const c = object({ id: '3', slug: 'c' });

		expect(
			unionObjects([
				[b, a],
				[b, c],
			]).map((o) => o.id),
		).toEqual(['1', '2', '3']);
	});
});

describe('objectFiltersToSearch with a page', () => {
	it('adds page after the filters, from the second page on', () => {
		expect(objectFiltersToSearch({ usedBy: ['a'] }, 3)).toBe(
			'?used_by=a&page=3',
		);
	});

	it('leaves page out for the first page, so page 1 has one URL', () => {
		expect(objectFiltersToSearch({ usedBy: [] }, 1)).toBe('');
	});
});

describe('parsePage', () => {
	it('reads the page, and treats anything unusable as the first', () => {
		expect(parsePage(new URLSearchParams('page=4'))).toBe(4);
		expect(parsePage(new URLSearchParams('page=abc'))).toBe(1);
		expect(parsePage(new URLSearchParams(''))).toBe(1);
		expect(parsePage(new URLSearchParams('page=0'))).toBe(1);
		expect(parsePage(new URLSearchParams('page=-1'))).toBe(1);
		expect(parsePage(new URLSearchParams('page=2.5'))).toBe(1);
	});
});

// alrayyes/Hush-Hush#897: the page size is in the URL beside the page, and the
// default size, like page 1, leaves no parameter.
describe('objectFiltersToSearch with a page size', () => {
	const none = { usedBy: [] } as unknown as Parameters<
		typeof objectFiltersToSearch
	>[0];

	it('leaves out the default size', () => {
		expect(objectFiltersToSearch(none, 1, 20)).toBe('');
	});

	it('writes a chosen size', () => {
		expect(objectFiltersToSearch(none, 1, 50)).toBe('?size=50');
	});

	it('writes the size beside the page', () => {
		expect(objectFiltersToSearch(none, 3, 100)).toBe('?page=3&size=100');
	});
});

describe('objectFiltersToSearch with a sort', () => {
	it('keeps the sort after the filters and the page', () => {
		expect(
			objectFiltersToSearch({ usedBy: ['a'] }, 2, 20, {
				column: 'updated',
				order: 'desc',
			}),
		).toBe('?used_by=a&page=2&sort=updated&order=desc');
	});
});

// alrayyes/hush-hush#1256: the consumer view is one consumer's filter plus the
// directory address to go back to.
describe('the consumer view', () => {
	const view = 'used_by=ci&from=%2Fconsumers%3Fq%3Dc';

	it('is read from the address and written back', () => {
		const filters = parseObjectFilters(new URLSearchParams(view));

		expect(filters.from).toBe('/consumers?q=c');
		expect(objectFiltersToSearch(filters)).toBe(`?${view}`);
	});

	it.each([
		'https://evil.example/consumers',
		'//evil.example',
		'/consumers-elsewhere',
		'/settings',
	])('ignores a from of %s', (from) => {
		const params = new URLSearchParams({ used_by: 'ci', from });

		expect(parseObjectFilters(params).from).toBeUndefined();
	});

	it.each(['', 'used_by=a&used_by=b&'])(
		'needs exactly one consumer (%s)',
		(used) => {
			const params = new URLSearchParams(`${used}from=%2Fconsumers`);

			expect(parseObjectFilters(params).from).toBeUndefined();
		},
	);
});

it('the text and tag filters ride in the address', () => {
	const narrowing = { query: 'web hook', tag: 'prod' };
	const search = objectFiltersToSearch(
		{ usedBy: [] },
		1,
		20,
		undefined,
		narrowing,
	);

	expect(search).toBe('?q=web+hook&tag=prod');
	expect(parseNarrowing(new URLSearchParams(search))).toEqual(narrowing);
	expect(parseNarrowing(new URLSearchParams(''))).toEqual({
		query: '',
		tag: null,
	});
});
