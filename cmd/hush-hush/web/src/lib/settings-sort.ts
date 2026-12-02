// Sorting for the Settings page's three tables. Like paging, each list keeps
// its own sort in the address under its own parameters.

import type { ConsumerTokenMetadata, Credential, TokenMetadata } from './api';
import { listPageHref, type SettingsList } from './settings-paging';
import {
	nextSort,
	parseSort,
	type Sort,
	type SortValue,
	withSort,
} from './table-sort';

export const CREDENTIAL_COLUMNS = ['nickname', 'added', 'last_used'] as const;
export const TOKEN_COLUMNS = [
	'description',
	'owner',
	'created',
	'expires',
	'last_used',
] as const;
export const CONSUMER_TOKEN_COLUMNS = [
	'consumer',
	'description',
	'created',
	'expires',
	'last_used',
] as const;

export type CredentialColumn = (typeof CREDENTIAL_COLUMNS)[number];
export type TokenColumn = (typeof TOKEN_COLUMNS)[number];
export type ConsumerTokenColumn = (typeof CONSUMER_TOKEN_COLUMNS)[number];

type ListColumn = {
	passkeys: CredentialColumn;
	tokens: TokenColumn;
	consumerTokens: ConsumerTokenColumn;
};

const COLUMNS: { [List in SettingsList]: readonly ListColumn[List][] } = {
	passkeys: CREDENTIAL_COLUMNS,
	tokens: TOKEN_COLUMNS,
	consumerTokens: CONSUMER_TOKEN_COLUMNS,
};

const PREFIX: Record<SettingsList, string> = {
	passkeys: 'passkey_',
	tokens: 'token_',
	consumerTokens: 'consumer_token_',
};

export function parseListSort<List extends SettingsList>(
	params: Pick<URLSearchParams, 'get'>,
	list: List,
): Sort<ListColumn[List]> | undefined {
	return parseSort<ListColumn[List]>(params, COLUMNS[list], PREFIX[list]);
}

// listSortHref is the address after activating a column's header. A new order
// starts that list from its first page.
export function listSortHref<List extends SettingsList>(
	current: Pick<URLSearchParams, 'get' | 'toString'>,
	list: List,
	column: ListColumn[List],
): string {
	const sort = nextSort(parseListSort(current, list), column);

	return listPageHref(withSort(current, sort, PREFIX[list]), list, 1);
}

function time(value: string | null | undefined): SortValue {
	return value ? Date.parse(value) : undefined;
}

export const CREDENTIAL_SORT_VALUES: Record<
	CredentialColumn,
	(credential: Credential) => SortValue
> = {
	nickname: (credential) => credential.nickname || undefined,
	added: (credential) => time(credential.created_at),
	last_used: (credential) => time(credential.last_used_at),
};

export const TOKEN_SORT_VALUES: Record<
	TokenColumn,
	(token: TokenMetadata) => SortValue
> = {
	description: (token) => token.description,
	owner: (token) => token.owner ?? 'cli',
	created: (token) => time(token.created_at),
	expires: (token) => time(token.expires_at),
	last_used: (token) => time(token.last_used_at),
};

export const CONSUMER_TOKEN_SORT_VALUES: Record<
	ConsumerTokenColumn,
	(token: ConsumerTokenMetadata) => SortValue
> = {
	consumer: (token) => token.consumer,
	description: (token) => token.description,
	created: (token) => time(token.created_at),
	expires: (token) => time(token.expires_at),
	last_used: (token) => time(token.last_used_at),
};
