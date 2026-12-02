import { describe, expect, test } from 'vitest';
import { nextSort, parseSort, sortRows, withSort } from './table-sort';

const COLUMNS = ['name', 'count'] as const;
const params = (query: string) => new URLSearchParams(query);

describe('parseSort', () => {
	test.each([
		['sort=name', { column: 'name', order: 'asc' }],
		['sort=count&order=desc', { column: 'count', order: 'desc' }],
		['sort=name&order=sideways', { column: 'name', order: 'asc' }],
		['sort=public_key', undefined],
		['order=desc', undefined],
		['', undefined],
	])('%j reads as %j', (query, sort) => {
		expect(parseSort(params(query), COLUMNS)).toEqual(sort);
	});

	test('a prefix gives a list its own parameters', () => {
		const query = params('sort=count&token_sort=name&token_order=desc');

		expect(parseSort(query, COLUMNS, 'token_')).toEqual({
			column: 'name',
			order: 'desc',
		});
	});
});

describe('nextSort', () => {
	test('a column starts ascending and then flips', () => {
		const first = nextSort(undefined, 'name');
		expect(first).toEqual({ column: 'name', order: 'asc' });

		const second = nextSort(first, 'name');
		expect(second).toEqual({ column: 'name', order: 'desc' });
		expect(nextSort(second, 'name')).toEqual(first);
	});

	test('another column starts ascending', () => {
		expect(nextSort({ column: 'name', order: 'asc' }, 'count')).toEqual({
			column: 'count',
			order: 'asc',
		});
	});
});

describe('withSort', () => {
	test('writes the sort and keeps the rest of the address', () => {
		const next = withSort(params('q=a'), { column: 'name', order: 'desc' });

		expect(next.toString()).toBe('q=a&sort=name&order=desc');
	});

	test('ascending is written without an order', () => {
		const next = withSort(
			params('token_order=desc'),
			{ column: 'name', order: 'asc' },
			'token_',
		);

		expect(next.toString()).toBe('token_sort=name');
	});

	test('leaves what it was given alone', () => {
		const current = params('q=a');
		withSort(current, { column: 'name', order: 'asc' });

		expect(current.toString()).toBe('q=a');
	});
});

describe('sortRows', () => {
	const rows = [
		{ name: 'item 10', count: 2 },
		{ name: 'Item 9', count: undefined },
		{ name: 'item 1', count: 11 },
	];
	const values = {
		name: (row: (typeof rows)[number]) => row.name,
		count: (row: (typeof rows)[number]) => row.count,
	};
	const names = (column: 'name' | 'count', order: 'asc' | 'desc') =>
		sortRows(rows, { column, order }, values).map((row) => row.name);

	test('text sorts without case and with numbers in order', () => {
		expect(names('name', 'asc')).toEqual(['item 1', 'Item 9', 'item 10']);
		expect(names('name', 'desc')).toEqual(['item 10', 'Item 9', 'item 1']);
	});

	test('numbers sort by size, and a row without a value stays last', () => {
		expect(names('count', 'asc')).toEqual(['item 10', 'item 1', 'Item 9']);
		expect(names('count', 'desc')).toEqual(['item 1', 'item 10', 'Item 9']);
	});

	test('no sort leaves the order the server sent', () => {
		expect(sortRows(rows, undefined, values)).toEqual(rows);
	});

	test('never reorders the list it was given', () => {
		const before = rows.map((row) => row.name);
		sortRows(rows, { column: 'name', order: 'asc' }, values);

		expect(rows.map((row) => row.name)).toEqual(before);
	});
});
