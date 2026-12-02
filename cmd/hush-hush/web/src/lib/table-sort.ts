// Column sorting for the app's tables. The sort lives in the address, so a
// reload or a shared link shows the same order, and a table with no sort there
// keeps the order the server sent.

export type SortOrder = 'asc' | 'desc';

export type Sort<Column extends string = string> = {
	column: Column;
	order: SortOrder;
};

// parseSort reads one table's sort. A page with several tables gives each a
// prefix. A column the table can't sort by reads as no sort.
export function parseSort<Column extends string>(
	params: Pick<URLSearchParams, 'get'>,
	columns: readonly Column[],
	prefix = '',
): Sort<Column> | undefined {
	const column = columns.find((c) => c === params.get(`${prefix}sort`));
	if (column === undefined) return undefined;

	return {
		column,
		order: params.get(`${prefix}order`) === 'desc' ? 'desc' : 'asc',
	};
}

// nextSort is what activating a column's header asks for.
export function nextSort<Column extends string>(
	current: Sort<Column> | undefined,
	column: Column,
): Sort<Column> {
	const flip = current?.column === column && current.order === 'asc';

	return { column, order: flip ? 'desc' : 'asc' };
}

// withSort is a copy of the address's parameters holding this sort. Ascending
// is the default, so only descending is written.
export function withSort(
	current: Pick<URLSearchParams, 'toString'>,
	sort: Sort,
	prefix = '',
): URLSearchParams {
	const params = new URLSearchParams(current.toString());
	params.set(`${prefix}sort`, sort.column);

	if (sort.order === 'desc') params.set(`${prefix}order`, 'desc');
	else params.delete(`${prefix}order`);

	return params;
}

export type SortValue = string | number | undefined;

const collator = new Intl.Collator(undefined, {
	numeric: true,
	sensitivity: 'base',
});

// sortRows returns the rows in the asked order. A row with no value for the
// column goes last either way, so "never used" doesn't crowd the top of a
// descending list.
export function sortRows<Row, Column extends string>(
	rows: readonly Row[],
	sort: Sort<Column> | undefined,
	values: Record<Column, (row: Row) => SortValue>,
): Row[] {
	if (sort === undefined) return [...rows];

	const value = values[sort.column];
	const direction = sort.order === 'desc' ? -1 : 1;

	return [...rows].sort((a, b) => {
		const x = value(a);
		const y = value(b);

		if (x === undefined || y === undefined) {
			return Number(x === undefined) - Number(y === undefined);
		}

		if (typeof x === 'number' && typeof y === 'number') {
			return direction * (x - y);
		}

		return direction * collator.compare(String(x), String(y));
	});
}
