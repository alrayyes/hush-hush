import type { ObjectMetadata } from './api';
import { actorName } from './attribution';
import { SECRETS_SIZES } from './pageSize';
import { type Sort, type SortValue, withSort } from './table-sort';

// The secrets overview's filters live in the URL, so a filtered view survives
// a reload and can be shared. These are the ones the list is read by; the text
// and tag (Narrowing, below) only narrow what was read, and are parsed apart so
// that typing doesn't fetch the list again.
// usedBy asks the API (GET /objects?used_by=, one call per consumer, any of
// them matches); the rest filter the loaded list, since GET /objects has no
// query for them and returns every object.
export type ObjectFilters = {
	usedBy: string[];
	createdBy?: string;
	createdSince?: string;
	updatedSince?: string;
	// Set when the list was opened from a consumer: the directory address to
	// go back to (alrayyes/hush-hush#1256).
	from?: string;
};

// Only the directory's own address, so ?from= can't send a reader elsewhere.
const DIRECTORY = /^\/consumers($|\?)/;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parseObjectFilters(
	params: Pick<URLSearchParams, 'get' | 'getAll'>,
): ObjectFilters {
	const filters: ObjectFilters = {
		usedBy: params.getAll('used_by').filter((name) => name !== ''),
	};
	const createdBy = params.get('created_by');
	const createdSince = params.get('created_since');
	const updatedSince = params.get('updated_since');

	const from = params.get('from');
	if (filters.usedBy.length === 1 && from && DIRECTORY.test(from)) {
		filters.from = from;
	}
	if (createdBy) filters.createdBy = createdBy;
	if (createdSince && DAY.test(createdSince)) {
		filters.createdSince = createdSince;
	}
	if (updatedSince && DAY.test(updatedSince)) {
		filters.updatedSince = updatedSince;
	}

	return filters;
}

export type Narrowing = { query: string; tag: string | null };

export function parseNarrowing(
	params: Pick<URLSearchParams, 'get'>,
): Narrowing {
	return { query: params.get('q') ?? '', tag: params.get('tag') || null };
}

// parsePage reads ?page= from the URL. Anything that isn't a whole number from
// 1 up is the first page; a page past the end is clamped where it is shown.
export function parsePage(params: Pick<URLSearchParams, 'get'>): number {
	const page = Number(params.get('page'));

	return Number.isInteger(page) && page >= 1 ? page : 1;
}

// The columns of the Secrets table a reader can sort by, and what each one
// compares.
export const OBJECT_COLUMNS = ['id', 'description', 'tags', 'updated'] as const;

export type ObjectColumn = (typeof OBJECT_COLUMNS)[number];

const time = (timestamp: string | undefined) =>
	timestamp ? new Date(timestamp).getTime() : undefined;

export const OBJECT_SORT_VALUES: Record<
	ObjectColumn,
	(object: ObjectMetadata) => SortValue
> = {
	id: (object) => object.slug,
	description: (object) => object.description || undefined,
	tags: (object) => object.tags.join(', ') || undefined,
	updated: (object) => time(object.updated_at),
};

// objectFiltersToSearch is the query string for a filter set, a page, a page
// size and a sort: '' when none is set, otherwise starting with '?'. Page 1 and
// the default size have no parameter.
export function objectFiltersToSearch(
	filters: ObjectFilters,
	page = 1,
	size: number = SECRETS_SIZES[0],
	sort?: Sort<ObjectColumn>,
	narrowing?: Narrowing,
): string {
	let params = new URLSearchParams();

	for (const name of filters.usedBy) params.append('used_by', name);
	if (filters.createdBy) params.set('created_by', filters.createdBy);
	if (filters.createdSince) params.set('created_since', filters.createdSince);
	if (filters.updatedSince) params.set('updated_since', filters.updatedSince);
	if (filters.from && filters.usedBy.length === 1) {
		params.set('from', filters.from);
	}
	if (narrowing?.query) params.set('q', narrowing.query);
	if (narrowing?.tag) params.set('tag', narrowing.tag);

	if (page > 1) params.set('page', String(page));
	if (size !== SECRETS_SIZES[0]) params.set('size', String(size));
	if (sort) params = withSort(params, sort);

	const search = params.toString();

	return search === '' ? '' : `?${search}`;
}

export function hasActiveFilters(filters: ObjectFilters): boolean {
	return (
		filters.usedBy.length > 0 ||
		Boolean(filters.createdBy) ||
		Boolean(filters.createdSince) ||
		Boolean(filters.updatedSince)
	);
}

// startOfDay is the chosen day's first moment in the browser's own time
// zone, which is how the date is shown everywhere else.
function startOfDay(day: string): number {
	return new Date(`${day}T00:00:00`).getTime();
}

function since(timestamp: string | undefined, day: string | undefined) {
	if (!day) return true;
	if (!timestamp) return false;

	return new Date(timestamp).getTime() >= startOfDay(day);
}

// matchesFilters applies the filters the browser owns; usedBy was already
// applied by the load function through the API.
export function matchesFilters(
	object: ObjectMetadata,
	filters: ObjectFilters,
): boolean {
	if (filters.createdBy) {
		if (!object.created_by) return false;
		if (actorName(object.created_by) !== filters.createdBy) return false;
	}

	return (
		since(object.created_at, filters.createdSince) &&
		since(object.updated_at, filters.updatedSince)
	);
}

// unionObjects merges per-consumer lists into one, each object once, in the
// API's own slug order.
export function unionObjects(lists: ObjectMetadata[][]): ObjectMetadata[] {
	const byId = new Map<string, ObjectMetadata>();

	for (const list of lists) {
		for (const object of list) byId.set(object.id, object);
	}

	return [...byId.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}
