import { describe, expect, it } from 'vitest';
import {
	CREDENTIAL_SORT_VALUES,
	listSortHref,
	parseListSort,
	TOKEN_COLUMNS,
} from './settings-sort';

// alrayyes/hush-hush#1131: each Settings list sorts on its own, under its own
// parameters, so sorting one leaves the others as they are.

const params = (query: string) => new URLSearchParams(query);

describe('parseListSort', () => {
	it('reads each list from its own parameters', () => {
		const query = params(
			'passkey_sort=added&token_sort=owner&token_order=desc&consumer_token_sort=consumer',
		);

		expect(parseListSort(query, 'passkeys')).toEqual({
			column: 'added',
			order: 'asc',
		});
		expect(parseListSort(query, 'tokens')).toEqual({
			column: 'owner',
			order: 'desc',
		});
		expect(parseListSort(query, 'consumerTokens')).toEqual({
			column: 'consumer',
			order: 'asc',
		});
	});

	it('ignores a column that list does not have', () => {
		expect(
			parseListSort(params('passkey_sort=owner'), 'passkeys'),
		).toBeUndefined();
		expect(TOKEN_COLUMNS).not.toContain('actions');
	});
});

describe('listSortHref', () => {
	it('sorts one list from its first page and keeps everything else', () => {
		const href = listSortHref(
			params('tab=tokens&token_page=3&passkey_page=2&passkey_sort=added'),
			'tokens',
			'last_used',
		);

		expect(href).toBe(
			'/settings?tab=tokens&passkey_page=2&passkey_sort=added&token_sort=last_used',
		);
	});

	it('flips the column the list is already sorted by', () => {
		expect(
			listSortHref(params('passkey_sort=nickname'), 'passkeys', 'nickname'),
		).toBe('/settings?passkey_sort=nickname&passkey_order=desc');
	});
});

describe('CREDENTIAL_SORT_VALUES', () => {
	it('compares times, with a passkey never used having none', () => {
		const credential = {
			id: 'a',
			nickname: '',
			created_at: '2026-01-01T00:00:00Z',
		};

		expect(CREDENTIAL_SORT_VALUES.added(credential)).toBe(
			Date.parse('2026-01-01T00:00:00Z'),
		);
		expect(CREDENTIAL_SORT_VALUES.last_used(credential)).toBeUndefined();
	});
});
