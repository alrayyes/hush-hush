<script lang="ts">
import { onMount } from 'svelte';
import {
	ApiError,
	type ConsumerTokenWithValue,
	createConsumerToken,
	createToken,
	deleteCredential,
	extendConsumerToken,
	extendToken,
	getRecoveryStatus,
	purgeConsumerToken,
	purgeToken,
	renameCredential,
	revokeConsumerToken,
	revokeToken,
	rotateConsumerToken,
	rotateToken,
	type TokenWithValue,
} from '#lib/api.js';
import { registerPasskey } from '#lib/auth.js';
import BulkExtendDialog from '#lib/BulkExtendDialog.svelte';
import ConsumerCombobox from '#lib/ConsumerCombobox.svelte';
import CopyableValue from '#lib/CopyableValue.svelte';
import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { Input } from '#lib/components/ui/input/index.js';
import { Label } from '#lib/components/ui/label/index.js';
import * as Tabs from '#lib/components/ui/tabs/index.js';
import { countLabel } from '#lib/count.js';
import { formatDate, formatTimestamp } from '#lib/datetime.js';
import ExpiryCell from '#lib/ExpiryCell.svelte';
import ExtendDialog from '#lib/ExtendDialog.svelte';
import HelpButton from '#lib/help/HelpButton.svelte';
import LearnMore from '#lib/help/LearnMore.svelte';
import Pager from '#lib/Pager.svelte';
import { slicePage } from '#lib/pageMath.js';
import RecoveryPhrase from '#lib/RecoveryPhrase.svelte';
import ResultCount from '#lib/ResultCount.svelte';
import SortHeader from '#lib/SortHeader.svelte';
import {
	listPageHref,
	parseListPage,
	SETTINGS_PAGE_SIZE,
	type SettingsList,
} from '#lib/settings-paging.js';
import {
	CONSUMER_TOKEN_SORT_VALUES,
	CREDENTIAL_SORT_VALUES,
	listSortHref,
	parseListSort,
	TOKEN_SORT_VALUES,
} from '#lib/settings-sort.js';
import {
	parseSettingsTab,
	SETTINGS_TABS,
	settingsTabHref,
} from '#lib/settings-tabs.js';
import TokenActions from '#lib/TokenActions.svelte';
import TokenCard from '#lib/TokenCard.svelte';
import { sortRows } from '#lib/table-sort.js';
import {
	countExpiring,
	expiringExtensions,
	findDuplicateToken,
	TTL_DAYS,
	ttlDaysToSeconds,
} from '#lib/tokens.js';
import { goto, invalidate } from '$app/navigation';
import { page } from '$app/state';
import type { PageData } from './$types';

let { data }: { data: PageData } = $props();

type ExtendTarget = {
	id: string;
	description: string;
	expires_at: string;
	extendable_until?: string;
};

function apiErrorMessage(err: unknown, fallback: string): string {
	return err instanceof ApiError ? err.message : fallback;
}

// Passkeys

let addOpen = $state(false);
let addNickname = $state('');
let addPending = $state(false);
let addError = $state('');

async function submitAdd(event: SubmitEvent) {
	event.preventDefault();
	addPending = true;
	addError = '';

	try {
		await registerPasskey(addNickname || undefined);
		addOpen = false;
		addNickname = '';
		await invalidate('app:settings');
	} catch (err) {
		addError = apiErrorMessage(err, 'Failed to register the passkey.');
	} finally {
		addPending = false;
	}
}

let renameOpen = $state(false);
let renameId = $state('');
let renameNickname = $state('');
let renameError = $state('');

function openRename(id: string, currentNickname: string | undefined) {
	renameId = id;
	renameNickname = currentNickname ?? '';
	renameError = '';
	renameOpen = true;
}

async function submitRename(event: SubmitEvent) {
	event.preventDefault();
	renameError = '';

	try {
		await renameCredential(renameId, renameNickname);
		renameOpen = false;
		await invalidate('app:settings');
	} catch (err) {
		renameError = apiErrorMessage(err, 'Failed to rename the passkey.');
	}
}

let deleteCredentialOpen = $state(false);
let deleteCredentialId = $state('');
let deleteCredentialError = $state('');

function openDeleteCredential(id: string) {
	deleteCredentialId = id;
	deleteCredentialError = '';
	deleteCredentialOpen = true;
}

async function confirmDeleteCredential() {
	deleteCredentialError = '';

	try {
		await deleteCredential(deleteCredentialId);
		deleteCredentialOpen = false;
		await invalidate('app:settings');
	} catch (err) {
		// web-ui/spec.md's own "last remaining credential" rule
		// (auth/spec.md's "Refusing to delete the last credential"
		// scenario) surfaces here as a plain 409 - shown in place
		// rather than crashing the page.
		deleteCredentialError = apiErrorMessage(
			err,
			'Failed to delete the passkey.',
		);
	}
}

// Tokens

let createTokenOpen = $state(false);
let tokenDescription = $state('');
let tokenTTLDays = $state(TTL_DAYS.default);
let tokenError = $state('');
let createdToken: TokenWithValue | null = $state(null);

function resetTokenForm() {
	tokenDescription = '';
	tokenTTLDays = TTL_DAYS.default;
	tokenError = '';
	createdToken = null;
}

async function submitCreateToken(event: SubmitEvent) {
	event.preventDefault();
	tokenError = '';

	try {
		createdToken = await createToken(
			tokenDescription,
			ttlDaysToSeconds(tokenTTLDays),
		);
		await invalidate('app:settings');
	} catch (err) {
		tokenError = apiErrorMessage(err, 'Failed to create the token.');
	}
}

function closeCreateToken() {
	createTokenOpen = false;
	resetTokenForm();
}

let revokeOpen = $state(false);
let revokeId = $state('');
let revokeError = $state('');

function openRevoke(id: string) {
	revokeId = id;
	revokeError = '';
	revokeOpen = true;
}

async function confirmRevoke() {
	revokeError = '';

	try {
		await revokeToken(revokeId);
		revokeOpen = false;
		await invalidate('app:settings');
	} catch (err) {
		revokeError = apiErrorMessage(err, 'Failed to revoke the token.');
	}
}

let extendOpen = $state(false);
let extendTarget = $state<ExtendTarget | null>(null);

function openExtend(token: ExtendTarget) {
	extendTarget = token;
	extendOpen = true;
}

let bulkExtendOpen = $state(false);
let extendConsumerOpen = $state(false);
let extendConsumerTarget = $state<ExtendTarget | null>(null);

function openExtendConsumer(token: ExtendTarget) {
	extendConsumerTarget = token;
	extendConsumerOpen = true;
}

let rotateOpen = $state(false);
let rotateId = $state('');
let rotateTTLDays = $state(TTL_DAYS.default);
let rotateError = $state('');
let rotatedToken: TokenWithValue | null = $state(null);

function openRotate(id: string) {
	rotateId = id;
	rotateTTLDays = TTL_DAYS.default;
	rotateError = '';
	rotatedToken = null;
	rotateOpen = true;
}

async function submitRotate(event: SubmitEvent) {
	event.preventDefault();
	rotateError = '';

	try {
		rotatedToken = await rotateToken(rotateId, ttlDaysToSeconds(rotateTTLDays));
		await invalidate('app:settings');
	} catch (err) {
		rotateError = apiErrorMessage(err, 'Failed to rotate the token.');
	}
}

function closeRotate() {
	rotateOpen = false;
	rotateId = '';
	rotateTTLDays = TTL_DAYS.default;
	rotateError = '';
	rotatedToken = null;
}

// Consumer tokens

// The Consumers directory links here with ?consumer=<name> (design.md's
// "Filtering lives in settings/+page.svelte" decision - GET
// /consumer-tokens has no server-side per-consumer filter, so +page.ts
// still fetches every token and this derives the filtered view instead).
const consumerFilter = $derived(page.url.searchParams.get('consumer') ?? '');

const filteredConsumerTokens = $derived(
	consumerFilter
		? data.consumerTokens.filter((token) => token.consumer === consumerFilter)
		: data.consumerTokens,
);
// Follows the consumer filter, so it extends what the list shows.
const bulkExtend = $derived(expiringExtensions(filteredConsumerTokens));

// Each list pages 10 at a time and keeps its own page in the address
// (alrayyes/Hush-Hush#896). The lists are loaded in full, so the totals are
// exact, and a page past the end shows the last page that has rows.
const passkeyPage = $derived(parseListPage(page.url.searchParams, 'passkeys'));
const tokenPage = $derived(parseListPage(page.url.searchParams, 'tokens'));
const consumerTokenPage = $derived(
	parseListPage(page.url.searchParams, 'consumerTokens'),
);

// Each list sorts on its own too (#1131), the whole list before it is paged.
const passkeySort = $derived(parseListSort(page.url.searchParams, 'passkeys'));
const tokenSort = $derived(parseListSort(page.url.searchParams, 'tokens'));
const consumerTokenSort = $derived(
	parseListSort(page.url.searchParams, 'consumerTokens'),
);
// The server refuses to delete the last one (409), so don't offer it.
const lastPasskey = $derived(data.credentials.length === 1);
const pagedCredentials = $derived(
	slicePage(
		sortRows(data.credentials, passkeySort, CREDENTIAL_SORT_VALUES),
		passkeyPage,
		SETTINGS_PAGE_SIZE,
	),
);
const pagedTokens = $derived(
	slicePage(
		sortRows(data.tokens, tokenSort, TOKEN_SORT_VALUES),
		tokenPage,
		SETTINGS_PAGE_SIZE,
	),
);
const pagedConsumerTokens = $derived(
	slicePage(
		sortRows(
			filteredConsumerTokens,
			consumerTokenSort,
			CONSUMER_TOKEN_SORT_VALUES,
		),
		consumerTokenPage,
		SETTINGS_PAGE_SIZE,
	),
);

function sortList<List extends SettingsList>(
	list: List,
	column: Parameters<typeof listSortHref<List>>[2],
) {
	void goto(listSortHref(page.url.searchParams, list, column), {
		replace: true,
		reset: false,
	});
}

function orderOf(
	sort: { column: string; order: 'asc' | 'desc' } | undefined,
	column: string,
) {
	return sort?.column === column ? sort.order : undefined;
}

// Each token tab counts its own tokens near expiry, the whole list rather than
// the page or the consumer filter (#1251).
const expiring = $derived<Partial<Record<string, number>>>({
	tokens: countExpiring(data.tokens),
	'consumer-tokens': countExpiring(data.consumerTokens),
});

// Without a working phrase, losing every passkey locks the owner out, so the
// tab says so before it's opened.
// A used phrase gets none: using one replaces every passkey, so only whoever
// used it would ever see it. A failed read shows nothing rather than a guess.
let recoveryMarker = $state('');
// Only the newest read counts, so a slow first read can't undo a later one.
let markerReads = 0;
async function readRecoveryMarker() {
	const read = ++markerReads;
	const status = await getRecoveryStatus().catch(() => undefined);
	if (read !== markerReads) return;
	if (!status) recoveryMarker = '';
	else if (!status.hasIdentity) recoveryMarker = 'not set up';
	else if (!status.createdAt) recoveryMarker = 'outdated';
	else recoveryMarker = '';
}
onMount(readRecoveryMarker);

const markers = $derived<Partial<Record<string, string>>>({
	recovery: recoveryMarker,
	...(expiring.tokens && { tokens: `${expiring.tokens} expiring` }),
	...(expiring['consumer-tokens'] && {
		'consumer-tokens': `${expiring['consumer-tokens']} expiring`,
	}),
});

// One list shows at a time, and the address says which (#1149).
const activeTab = $derived(parseSettingsTab(page.url.searchParams));

function selectTab(value: string) {
	const tab = parseSettingsTab(new URLSearchParams({ tab: value }));
	void goto(settingsTabHref(page.url.searchParams, tab), {
		replace: true,
		reset: false,
	});
}

function clearConsumerFilter() {
	const url = new URL(page.url.href);
	// Without the filter the address would no longer pick this tab by itself.
	url.searchParams.set('tab', 'consumer-tokens');
	url.searchParams.delete('consumer');
	url.searchParams.delete('consumer_token_page');
	void goto(url, { replace: true, reset: false });
}

let createConsumerTokenOpen = $state(false);
let consumerTokenConsumer: string[] = $state([]);
let consumerTokenDescription = $state('');
let consumerTokenTTLDays = $state(TTL_DAYS.default);
let consumerTokenError = $state('');
// The active token this form would repeat, if any (#711). Only a warning:
// a second token with one description is sometimes meant, as in a rotation
// overlap, so the button changes its label and the form still submits.
const duplicateConsumerToken = $derived(
	findDuplicateToken(
		data.consumerTokens,
		consumerTokenConsumer[0] ?? '',
		consumerTokenDescription,
	),
);
let createdConsumerToken: ConsumerTokenWithValue | null = $state(null);

function resetConsumerTokenForm() {
	consumerTokenConsumer = [];
	consumerTokenDescription = '';
	consumerTokenTTLDays = TTL_DAYS.default;
	consumerTokenError = '';
	createdConsumerToken = null;
}

async function submitCreateConsumerToken(event: SubmitEvent) {
	event.preventDefault();
	consumerTokenError = '';

	try {
		createdConsumerToken = await createConsumerToken(
			consumerTokenConsumer[0],
			consumerTokenDescription,
			ttlDaysToSeconds(consumerTokenTTLDays),
		);
		await invalidate('app:settings');
	} catch (err) {
		consumerTokenError = apiErrorMessage(err, 'Failed to create the token.');
	}
}

function closeCreateConsumerToken() {
	createConsumerTokenOpen = false;
	resetConsumerTokenForm();
}

let revokeConsumerTokenOpen = $state(false);
let revokeConsumerTokenId = $state('');
let revokeConsumerTokenError = $state('');

function openRevokeConsumerToken(id: string) {
	revokeConsumerTokenId = id;
	revokeConsumerTokenError = '';
	revokeConsumerTokenOpen = true;
}

async function confirmRevokeConsumerToken() {
	revokeConsumerTokenError = '';

	try {
		await revokeConsumerToken(revokeConsumerTokenId);
		revokeConsumerTokenOpen = false;
		await invalidate('app:settings');
	} catch (err) {
		revokeConsumerTokenError = apiErrorMessage(
			err,
			'Failed to revoke the token.',
		);
	}
}

let rotateConsumerTokenOpen = $state(false);
let rotateConsumerTokenId = $state('');
let rotateConsumerTokenTTLDays = $state(TTL_DAYS.default);
let rotateConsumerTokenError = $state('');
let rotatedConsumerToken: ConsumerTokenWithValue | null = $state(null);

function openRotateConsumerToken(id: string) {
	rotateConsumerTokenId = id;
	rotateConsumerTokenTTLDays = TTL_DAYS.default;
	rotateConsumerTokenError = '';
	rotatedConsumerToken = null;
	rotateConsumerTokenOpen = true;
}

async function submitRotateConsumerToken(event: SubmitEvent) {
	event.preventDefault();
	rotateConsumerTokenError = '';

	try {
		rotatedConsumerToken = await rotateConsumerToken(
			rotateConsumerTokenId,
			ttlDaysToSeconds(rotateConsumerTokenTTLDays),
		);
		await invalidate('app:settings');
	} catch (err) {
		rotateConsumerTokenError = apiErrorMessage(
			err,
			'Failed to rotate the token.',
		);
	}
}

function closeRotateConsumerToken() {
	rotateConsumerTokenOpen = false;
	rotateConsumerTokenId = '';
	rotateConsumerTokenTTLDays = TTL_DAYS.default;
	rotateConsumerTokenError = '';
	rotatedConsumerToken = null;
}

// Purge (alrayyes/hush-hush#441) - a hard-delete restricted to a token
// that's already dead (revoked or expired, per the token's allowed_actions).

let purgeOpen = $state(false);
let purgeId = $state('');
let purgeError = $state('');

function openPurge(id: string) {
	purgeId = id;
	purgeError = '';
	purgeOpen = true;
}

async function confirmPurge() {
	purgeError = '';

	try {
		await purgeToken(purgeId);
		purgeOpen = false;
		await invalidate('app:settings');
	} catch (err) {
		purgeError = apiErrorMessage(err, 'Failed to delete the token.');
	}
}

let purgeConsumerTokenOpen = $state(false);
let purgeConsumerTokenId = $state('');
let purgeConsumerTokenError = $state('');

function openPurgeConsumerToken(id: string) {
	purgeConsumerTokenId = id;
	purgeConsumerTokenError = '';
	purgeConsumerTokenOpen = true;
}

async function confirmPurgeConsumerToken() {
	purgeConsumerTokenError = '';

	try {
		await purgeConsumerToken(purgeConsumerTokenId);
		purgeConsumerTokenOpen = false;
		await invalidate('app:settings');
	} catch (err) {
		purgeConsumerTokenError = apiErrorMessage(
			err,
			'Failed to delete the token.',
		);
	}
}

// On a narrow screen the row of tabs scrolls (#1253): bring the current one
// into view, both on opening the page and when the address changes tab.
let tabList = $state<HTMLElement | null>(null);

$effect(() => {
	const index = SETTINGS_TABS.findIndex((tab) => tab.id === activeTab);
	tabList
		?.querySelectorAll('[role="tab"]')
		[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});
</script>

<svelte:head>
	<title>Settings - hush-hush</title>
</svelte:head>

<main class="mx-auto my-8 max-w-280 px-4">
	<header class="flex items-center gap-2">
		<h1>Settings</h1>
		<HelpButton />
	</header>

	<Tabs.Root bind:value={() => activeTab, selectTab}>
		<Tabs.List
			bind:ref={tabList}
			aria-label="Settings sections"
			class="gap-x-0.5 min-[390px]:gap-x-3 sm:gap-x-6"
		>
			{#each SETTINGS_TABS as tab (tab.id)}
				<!-- Where the four don't fit on a row as they are, a label takes a
				second line rather than the list scrolling (#1253). -->
				<Tabs.Trigger
					value={tab.id}
					class="min-w-min shrink whitespace-normal text-sm sm:text-base"
				>
					{tab.label}
					{#if markers[tab.id]}
						<span
							class="inline-block rounded-full border border-warning px-1 text-xs font-semibold sm:px-2 text-warning"
						>
							{markers[tab.id]}
						</span>
					{/if}
				</Tabs.Trigger>
			{/each}
		</Tabs.List>

		<Tabs.Content value="passkeys">
			<header class="flex flex-wrap items-center justify-end gap-2">
				<h2 class="sr-only">Passkeys</h2>
				<Dialog.Root bind:open={addOpen}>
					<Dialog.Trigger class={buttonVariants({ variant: 'default' })}>
						Add passkey
					</Dialog.Trigger>
					<Dialog.Content>
						<Dialog.Header>
							<Dialog.Title>Add a passkey</Dialog.Title>
						</Dialog.Header>
						<form onsubmit={submitAdd}>
							<div class="space-y-4">
								<p class="m-0 text-sm text-text-muted">
									You'll tap one of your passkeys first, to confirm it's you. Then you'll set up the new one.
								</p>
								<div class="space-y-1">
									<Label for="add-nickname">Nickname (optional)</Label>
									<Input id="add-nickname" class="w-full" bind:value={addNickname} />
								</div>

								{#if addError}
									<p role="alert" class="text-error">{addError}</p>
								{/if}
							</div>

							<Dialog.Footer class="mt-4">
								<Dialog.Close class={buttonVariants({ variant: 'outline' })}>
									Cancel
								</Dialog.Close>
								<Button type="submit" disabled={addPending}>
									{addPending ? 'Waiting for your browser…' : 'Register'}
								</Button>
							</Dialog.Footer>
						</form>
					</Dialog.Content>
				</Dialog.Root>
			</header>

			<ResultCount summary={countLabel(data.credentials.length, 'passkey')} />

			<ul aria-label="Passkey list" class="m-0 list-none space-y-3 p-0 md:hidden">
				{#each pagedCredentials as credential (credential.id)}
					<li class="space-y-2 rounded-lg border border-border bg-background p-4">
						<span class="block min-w-0 break-words font-semibold">{credential.nickname ?? ''}</span>
						<dl class="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
							<dt class="text-text-muted">Added</dt>
							<dd class="m-0">
								<time datetime={credential.created_at} title={credential.created_at}>
									{formatDate(credential.created_at)}
								</time>
							</dd>
							<dt class="text-text-muted">Last used</dt>
							<dd class="m-0">
								{#if credential.last_used_at}
									<time datetime={credential.last_used_at} title={credential.last_used_at}>
										{formatTimestamp(credential.last_used_at)}
									</time>
								{:else}
									never
								{/if}
							</dd>
						</dl>
						<div class="flex flex-wrap gap-3">
							<Button
								variant="outline"
								class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9"
								onclick={() => openRename(credential.id, credential.nickname)}
							>
								Rename
							</Button>
							<Button
								variant="destructive"
								class="min-h-11 compact:min-h-9 min-w-11 compact:min-w-9"
								disabled={lastPasskey}
								aria-describedby={lastPasskey ? 'last-passkey-card' : undefined}
								onclick={() => openDeleteCredential(credential.id)}
							>
								Delete
							</Button>
						</div>
						{#if lastPasskey}
							<p id="last-passkey-card" class="m-0 text-sm text-text-muted">
								Add another passkey first.
							</p>
						{/if}
					</li>
				{/each}
			</ul>

			<table class="responsive-table hidden md:table">
				<thead>
					<tr>
						<SortHeader
							label="Nickname"
							order={orderOf(passkeySort, 'nickname')}
							onsort={() => sortList('passkeys', 'nickname')}
						/>
						<SortHeader
							label="Added"
							order={orderOf(passkeySort, 'added')}
							onsort={() => sortList('passkeys', 'added')}
						/>
						<SortHeader
							label="Last used"
							order={orderOf(passkeySort, 'last_used')}
							onsort={() => sortList('passkeys', 'last_used')}
						/>
						<th scope="col" class="px-3 py-3 xl:px-4">Actions</th>
					</tr>
				</thead>
				<tbody>
					{#each pagedCredentials as credential (credential.id)}
						<tr>
							<td data-label="Nickname">{credential.nickname ?? ''}</td>
							<td data-label="Added">
								<time datetime={credential.created_at} title={credential.created_at}>
									{formatDate(credential.created_at)}
								</time>
							</td>
							<td data-label="Last used" class="whitespace-nowrap">
								{#if credential.last_used_at}
									<time datetime={credential.last_used_at} title={credential.last_used_at}>
										{formatTimestamp(credential.last_used_at)}
									</time>
								{:else}
									never
								{/if}
							</td>
							<td data-label="Actions" class="row-actions">
								<div class="flex flex-wrap items-center justify-end gap-3 lg:flex-nowrap">
									<Button
										variant="outline"
										size="sm" class="min-h-11 compact:min-h-9"
										onclick={() => openRename(credential.id, credential.nickname)}
									>
										Rename
									</Button>
									<Button
										variant="destructive"
										size="sm" class="min-h-11 compact:min-h-9"
										disabled={lastPasskey}
										aria-describedby={lastPasskey ? 'last-passkey-row' : undefined}
										onclick={() => openDeleteCredential(credential.id)}
									>
										Delete
									</Button>
								</div>
								{#if lastPasskey}
									<p id="last-passkey-row" class="m-0 mt-1 text-right text-sm text-text-muted">
										Add another passkey first.
									</p>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>

			<Pager
				page={passkeyPage}
				total={data.credentials.length}
				pageSize={SETTINGS_PAGE_SIZE}
				href={(n) => listPageHref(page.url.searchParams, 'passkeys', n)}
				label="Passkeys pages"
				keepScroll
			/>
		</Tabs.Content>

		<Tabs.Content value="recovery">
			<RecoveryPhrase onchange={readRecoveryMarker} />
		</Tabs.Content>

		<Tabs.Content value="tokens">
			<header class="flex flex-wrap items-center justify-end gap-2">
				<h2 class="sr-only">Bearer tokens</h2>
				<Dialog.Root
					bind:open={createTokenOpen}
					onOpenChange={(open) => {
						if (!open) resetTokenForm();
					}}
				>
					<Dialog.Trigger class={buttonVariants({ variant: 'default' })}>
						New token
					</Dialog.Trigger>
					<Dialog.Content>
						{#if createdToken}
							<Dialog.Header>
								<Dialog.Title>Token created</Dialog.Title>
							</Dialog.Header>
							<div class="space-y-4">
								<p role="alert" class="font-bold text-warning">
									This value is shown once. It will not be shown again - store it now.
								</p>
								<CopyableValue value={createdToken.value} label="Token value" noun="token" />
							</div>
							<Dialog.Footer>
								<Button onclick={closeCreateToken}>Done</Button>
							</Dialog.Footer>
						{:else}
							<Dialog.Header>
								<Dialog.Title>Create a token</Dialog.Title>
							</Dialog.Header>
							<form onsubmit={submitCreateToken}>
								<div class="space-y-4">
									<div class="space-y-1">
										<Label for="token-description">Description</Label>
										<Input
											id="token-description"
											class="w-full"
											bind:value={tokenDescription}
											required
										/>
									</div>

									<div class="space-y-1">
										<Label for="token-ttl">Valid for (days)</Label>
										<Input
											id="token-ttl"
											aria-describedby="token-ttl-hint"
											class="w-full"
											type="number"
											min={TTL_DAYS.min}
											max={TTL_DAYS.max}
											bind:value={tokenTTLDays}
											required
										/>
									<p id="token-ttl-hint" class="text-sm text-text-muted">
											From {TTL_DAYS.min} to {TTL_DAYS.max} days.
									</p>
									</div>

									{#if tokenError}
										<p role="alert" class="text-error">{tokenError}</p>
									{/if}
								</div>

								<Dialog.Footer class="mt-4">
									<Dialog.Close class={buttonVariants({ variant: 'outline' })}>
										Cancel
									</Dialog.Close>
									<Button type="submit">Create</Button>
								</Dialog.Footer>
							</form>
						{/if}
					</Dialog.Content>
				</Dialog.Root>
			</header>

			<p class="my-2 text-sm text-text-muted">
				Bearer tokens change secrets; consumer tokens only read them.
				<LearnMore article="tokens" term="bearer and consumer tokens" />
			</p>

			<ResultCount summary={countLabel(data.tokens.length, 'bearer token')} />

			<ul aria-label="Bearer token list" class="m-0 list-none space-y-3 p-0 md:hidden">
				{#each pagedTokens as token (token.id)}
					<TokenCard
						{token}
						subtitle={token.owner ?? 'cli'}
						onextend={() => openExtend(token)}
						onrotate={() => openRotate(token.id)}
						onrevoke={() => openRevoke(token.id)}
						onpurge={() => openPurge(token.id)}
					/>
				{/each}
			</ul>

			<table class="responsive-table hidden md:table">
				<thead>
					<tr>
						<SortHeader
							label="Description"
							order={orderOf(tokenSort, 'description')}
							onsort={() => sortList('tokens', 'description')}
						/>
						<SortHeader
							label="Owner"
							order={orderOf(tokenSort, 'owner')}
							onsort={() => sortList('tokens', 'owner')}
						/>
						<SortHeader
							label="Created"
							order={orderOf(tokenSort, 'created')}
							onsort={() => sortList('tokens', 'created')}
						/>
						<SortHeader
							label="Expires"
							order={orderOf(tokenSort, 'expires')}
							onsort={() => sortList('tokens', 'expires')}
						/>
						<SortHeader
							label="Last used"
							order={orderOf(tokenSort, 'last_used')}
							onsort={() => sortList('tokens', 'last_used')}
						/>
						<th scope="col" class="px-3 py-3 xl:px-4">Actions</th>
					</tr>
				</thead>
				<tbody>
					{#each pagedTokens as token (token.id)}
						<tr>
							<td data-label="Description">{token.description}</td>
							<td data-label="Owner">{token.owner ?? 'cli'}</td>
							<td data-label="Created" class="whitespace-nowrap">
								<time datetime={token.created_at} title={token.created_at}>
									{formatDate(token.created_at)}
								</time>
							</td>
							<!-- The cards show the same time left as a badge
								(lib/TokenCard.svelte); e2e/layout-parity.ts fails if they drift
								(alrayyes/hush-hush#577). -->
							<td data-label="Expires" class="whitespace-nowrap">
								<ExpiryCell {token} />
							</td>
							<td data-label="Last used" class="xl:whitespace-nowrap">
								{#if token.last_used_at}
									<time datetime={token.last_used_at} title={token.last_used_at}>
										{formatTimestamp(token.last_used_at)}
									</time>
								{:else}
									never
								{/if}
							</td>
							<td data-label="Actions" class="row-actions">
								<div class="flex flex-wrap items-center justify-end gap-3 lg:flex-nowrap">
									<TokenActions
										{token}
										size="sm"
										onextend={() => openExtend(token)}
										onrotate={() => openRotate(token.id)}
										onrevoke={() => openRevoke(token.id)}
										onpurge={() => openPurge(token.id)}
									/>
								</div>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>

			<Pager
				page={tokenPage}
				total={data.tokens.length}
				pageSize={SETTINGS_PAGE_SIZE}
				href={(n) => listPageHref(page.url.searchParams, 'tokens', n)}
				label="Bearer tokens pages"
				keepScroll
			/>
		</Tabs.Content>

		<Tabs.Content value="consumer-tokens">
			<header class="flex flex-wrap items-center justify-end gap-2">
				<h2 class="sr-only">Consumer tokens</h2>
				{#if bulkExtend.extendable.length >= 2}
					<Button variant="outline" onclick={() => (bulkExtendOpen = true)}>
						Extend expiring ({bulkExtend.extendable.length})
					</Button>
				{/if}
				<Dialog.Root
					bind:open={createConsumerTokenOpen}
					onOpenChange={(open) => {
						if (!open) resetConsumerTokenForm();
					}}
				>
					<Dialog.Trigger class={buttonVariants({ variant: 'default' })}>
						New consumer token
					</Dialog.Trigger>
					<Dialog.Content>
						{#if createdConsumerToken}
							<Dialog.Header>
								<Dialog.Title>Token created</Dialog.Title>
							</Dialog.Header>
							<div class="space-y-4">
								<p role="alert" class="font-bold text-warning">
									This value is shown once. It will not be shown again - store it now.
								</p>
								<CopyableValue value={createdConsumerToken.value} label="Token value" noun="token" />
							</div>
							<Dialog.Footer>
								<Button onclick={closeCreateConsumerToken}>Done</Button>
							</Dialog.Footer>
						{:else}
							<Dialog.Header>
								<Dialog.Title>Create a consumer token</Dialog.Title>
							</Dialog.Header>
							<form onsubmit={submitCreateConsumerToken}>
								<div class="space-y-4">
									<div class="space-y-1">
										<Label for="consumer-token-consumer">Consumer</Label>
										<ConsumerCombobox
											id="consumer-token-consumer"
											bind:value={consumerTokenConsumer}
											max={1}
											showKeyStatus={false}
										/>
									</div>

									<div class="space-y-1">
										<Label for="consumer-token-description">Description</Label>
										<Input
											id="consumer-token-description"
											class="w-full"
											bind:value={consumerTokenDescription}
											required
										/>
									</div>

									<div class="space-y-1">
										<Label for="consumer-token-ttl">Valid for (days)</Label>
										<Input
											id="consumer-token-ttl"
											aria-describedby="consumer-token-ttl-hint"
											class="w-full"
											type="number"
											min={TTL_DAYS.min}
											max={TTL_DAYS.max}
											bind:value={consumerTokenTTLDays}
											required
										/>
									<p id="consumer-token-ttl-hint" class="text-sm text-text-muted">
											From {TTL_DAYS.min} to {TTL_DAYS.max} days.
									</p>
									</div>

									{#if duplicateConsumerToken}
										<p role="alert" class="text-warning">
											{duplicateConsumerToken.consumer} already has an active token with
											this description: ID {duplicateConsumerToken.id}, created
											<time
												datetime={duplicateConsumerToken.created_at}
												title={duplicateConsumerToken.created_at}
											>
												{formatTimestamp(duplicateConsumerToken.created_at)}
											</time>. Create another only if you mean to have two.
										</p>
									{/if}

									{#if consumerTokenError}
										<p role="alert" class="text-error">{consumerTokenError}</p>
									{/if}
								</div>

								<Dialog.Footer class="mt-4">
									<Dialog.Close class={buttonVariants({ variant: 'outline' })}>
										Cancel
									</Dialog.Close>
									<Button type="submit" disabled={consumerTokenConsumer.length === 0}>
										{duplicateConsumerToken ? 'Create anyway' : 'Create'}
									</Button>
								</Dialog.Footer>
							</form>
						{/if}
					</Dialog.Content>
				</Dialog.Root>
			</header>

			<p class="my-2 text-sm text-text-muted">
				Bearer tokens change secrets; consumer tokens only read them.
				<LearnMore article="tokens" term="bearer and consumer tokens" />
			</p>

			<ResultCount
				summary={consumerFilter
					? countLabel(filteredConsumerTokens.length, 'consumer token', data.consumerTokens.length)
					: countLabel(data.consumerTokens.length, 'consumer token')}
				chips={consumerFilter
					? [{ label: `consumer: ${consumerFilter}`, remove: 'Remove consumer filter', onremove: clearConsumerFilter }]
					: []}
				onclearall={consumerFilter ? clearConsumerFilter : undefined}
			/>

			<ul aria-label="Consumer token list" class="m-0 list-none space-y-3 p-0 md:hidden">
				{#each pagedConsumerTokens as token (token.id)}
					<TokenCard
						{token}
						subtitle={token.consumer}
						showId
						onextend={() => openExtendConsumer(token)}
						onrotate={() => openRotateConsumerToken(token.id)}
						onrevoke={() => openRevokeConsumerToken(token.id)}
						onpurge={() => openPurgeConsumerToken(token.id)}
					/>
				{/each}
			</ul>

			<table class="responsive-table hidden md:table">
				<thead>
					<tr>
						<SortHeader
							label="Consumer"
							order={orderOf(consumerTokenSort, 'consumer')}
							onsort={() => sortList('consumerTokens', 'consumer')}
						/>
						<SortHeader
							label="Description"
							order={orderOf(consumerTokenSort, 'description')}
							onsort={() => sortList('consumerTokens', 'description')}
						/>
						<SortHeader
							label="Created"
							order={orderOf(consumerTokenSort, 'created')}
							onsort={() => sortList('consumerTokens', 'created')}
						/>
						<SortHeader
							label="Expires"
							order={orderOf(consumerTokenSort, 'expires')}
							onsort={() => sortList('consumerTokens', 'expires')}
						/>
						<SortHeader
							label="Last used"
							order={orderOf(consumerTokenSort, 'last_used')}
							onsort={() => sortList('consumerTokens', 'last_used')}
						/>
						<th scope="col" class="px-3 py-3 xl:px-4">Actions</th>
					</tr>
				</thead>
				<tbody>
					{#each pagedConsumerTokens as token (token.id)}
						<tr>
							<td data-label="Consumer" class="xl:whitespace-nowrap">{token.consumer}</td>
							<td data-label="Description">
								{token.description}
								<span class="block text-xs text-text-muted">
									ID <code data-testid="token-id" class="font-mono select-all">{token.id}</code>
								</span>
							</td>
							<td data-label="Created" class="xl:whitespace-nowrap">
								<time datetime={token.created_at} title={token.created_at}>
									{formatDate(token.created_at)}
								</time>
							</td>
							<!-- The cards show the same time left as a badge
								(lib/TokenCard.svelte); e2e/layout-parity.ts fails if they drift
								(alrayyes/hush-hush#577). -->
							<td data-label="Expires" class="xl:whitespace-nowrap">
								<ExpiryCell {token} />
							</td>
							<td data-label="Last used" class="xl:whitespace-nowrap">
								{#if token.last_used_at}
									<time datetime={token.last_used_at} title={token.last_used_at}>
										{formatTimestamp(token.last_used_at)}
									</time>
								{:else}
									never
								{/if}
							</td>
							<td data-label="Actions" class="row-actions">
								<div class="flex flex-wrap items-center justify-end gap-3 lg:flex-nowrap">
									<TokenActions
										{token}
										size="sm"
										onextend={() => openExtendConsumer(token)}
										onrotate={() => openRotateConsumerToken(token.id)}
										onrevoke={() => openRevokeConsumerToken(token.id)}
										onpurge={() => openPurgeConsumerToken(token.id)}
									/>
								</div>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>

			<Pager
				page={consumerTokenPage}
				total={filteredConsumerTokens.length}
				pageSize={SETTINGS_PAGE_SIZE}
				href={(n) => listPageHref(page.url.searchParams, 'consumerTokens', n)}
				label="Consumer tokens pages"
				keepScroll
			/>
		</Tabs.Content>
	</Tabs.Root>
</main>

<Dialog.Root bind:open={renameOpen}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>Rename passkey</Dialog.Title>
		</Dialog.Header>
		<form onsubmit={submitRename}>
			<div class="space-y-4">
				<div class="space-y-1">
					<Label for="rename-nickname">Nickname</Label>
					<Input id="rename-nickname" class="w-full" bind:value={renameNickname} required />
				</div>

				{#if renameError}
					<p role="alert" class="text-error">{renameError}</p>
				{/if}
			</div>

			<Dialog.Footer class="mt-4">
				<Dialog.Close class={buttonVariants({ variant: 'outline' })}>Cancel</Dialog.Close>
				<Button type="submit">Save</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={deleteCredentialOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete this passkey?</AlertDialog.Title>
			<AlertDialog.Description>
				You won't be able to sign in with it any more.
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if deleteCredentialError}
			<p role="alert" class="text-error">{deleteCredentialError}</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" onclick={confirmDeleteCredential}>
				Delete
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={revokeOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Revoke this token?</AlertDialog.Title>
			<AlertDialog.Description>
				Anything still using it will stop being able to write.
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if revokeError}
			<p role="alert" class="text-error">{revokeError}</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" onclick={confirmRevoke}>
				Revoke
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

{#if extendTarget}
	<ExtendDialog
		bind:open={extendOpen}
		token={extendTarget}
		extend={extendToken}
		onextended={() => invalidate('app:settings')}
		oncreate={() => (createTokenOpen = true)}
	/>
{/if}
<BulkExtendDialog
	bind:open={bulkExtendOpen}
	tokens={bulkExtend.extendable}
	atLimit={bulkExtend.atLimit}
	extend={extendConsumerToken}
	onextended={() => invalidate('app:settings')}
/>
{#if extendConsumerTarget}
	<ExtendDialog
		bind:open={extendConsumerOpen}
		token={extendConsumerTarget}
		extend={extendConsumerToken}
		onextended={() => invalidate('app:settings')}
		oncreate={() => (createConsumerTokenOpen = true)}
	/>
{/if}

<Dialog.Root
	bind:open={rotateOpen}
	onOpenChange={(open) => {
		if (!open) closeRotate();
	}}
>
	<Dialog.Content>
		{#if rotatedToken}
			<Dialog.Header>
				<Dialog.Title>Token rotated</Dialog.Title>
			</Dialog.Header>
			<div class="space-y-4">
				<p role="alert" class="font-bold text-warning">
					This value is shown once. It will not be shown again - store it now.
				</p>
				<CopyableValue value={rotatedToken.value} label="Token value" noun="token" />
			</div>
			<Dialog.Footer>
				<Button onclick={closeRotate}>Done</Button>
			</Dialog.Footer>
		{:else}
			<Dialog.Header>
				<Dialog.Title>Rotate this token?</Dialog.Title>
			</Dialog.Header>
			<form onsubmit={submitRotate}>
				<div class="space-y-4">
					<div class="space-y-1">
						<Label for="rotate-ttl">Valid for (days)</Label>
						<Input
							id="rotate-ttl"
							aria-describedby="rotate-ttl-hint"
							class="w-full"
							type="number"
							min={TTL_DAYS.min}
							max={TTL_DAYS.max}
							bind:value={rotateTTLDays}
							required
						/>
					<p id="rotate-ttl-hint" class="text-sm text-text-muted">
							From {TTL_DAYS.min} to {TTL_DAYS.max} days.
					</p>
					</div>

					{#if rotateError}
						<p role="alert" class="text-error">{rotateError}</p>
					{/if}
				</div>

				<Dialog.Footer class="mt-4">
					<Dialog.Close class={buttonVariants({ variant: 'outline' })}>
						Cancel
					</Dialog.Close>
					<Button type="submit">Rotate</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={revokeConsumerTokenOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Revoke this token?</AlertDialog.Title>
			<AlertDialog.Description>
				That consumer will immediately lose read access.
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if revokeConsumerTokenError}
			<p role="alert" class="text-error">{revokeConsumerTokenError}</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" onclick={confirmRevokeConsumerToken}>
				Revoke
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<Dialog.Root
	bind:open={rotateConsumerTokenOpen}
	onOpenChange={(open) => {
		if (!open) closeRotateConsumerToken();
	}}
>
	<Dialog.Content>
		{#if rotatedConsumerToken}
			<Dialog.Header>
				<Dialog.Title>Token rotated</Dialog.Title>
			</Dialog.Header>
			<div class="space-y-4">
				<p role="alert" class="font-bold text-warning">
					This value is shown once. It will not be shown again - store it now.
				</p>
				<CopyableValue value={rotatedConsumerToken.value} label="Token value" noun="token" />
			</div>
			<Dialog.Footer>
				<Button onclick={closeRotateConsumerToken}>Done</Button>
			</Dialog.Footer>
		{:else}
			<Dialog.Header>
				<Dialog.Title>Rotate this token?</Dialog.Title>
			</Dialog.Header>
			<form onsubmit={submitRotateConsumerToken}>
				<div class="space-y-4">
					<div class="space-y-1">
						<Label for="rotate-consumer-token-ttl">Valid for (days)</Label>
						<Input
							id="rotate-consumer-token-ttl"
							aria-describedby="rotate-consumer-token-ttl-hint"
							class="w-full"
							type="number"
							min={TTL_DAYS.min}
							max={TTL_DAYS.max}
							bind:value={rotateConsumerTokenTTLDays}
							required
						/>
					<p id="rotate-consumer-token-ttl-hint" class="text-sm text-text-muted">
							From {TTL_DAYS.min} to {TTL_DAYS.max} days.
					</p>
					</div>

					{#if rotateConsumerTokenError}
						<p role="alert" class="text-error">{rotateConsumerTokenError}</p>
					{/if}
				</div>

				<Dialog.Footer class="mt-4">
					<Dialog.Close class={buttonVariants({ variant: 'outline' })}>
						Cancel
					</Dialog.Close>
					<Button type="submit">Rotate</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={purgeOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete this token permanently?</AlertDialog.Title>
			<AlertDialog.Description>
				This can't be undone. Audit-log entries referencing it will show as
				unresolvable afterward.
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if purgeError}
			<p role="alert" class="text-error">{purgeError}</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" onclick={confirmPurge}>
				Delete permanently
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={purgeConsumerTokenOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete this token permanently?</AlertDialog.Title>
			<AlertDialog.Description>
				This can't be undone. Audit-log entries referencing it will show as
				unresolvable afterward.
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if purgeConsumerTokenError}
			<p role="alert" class="text-error">{purgeConsumerTokenError}</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				onclick={confirmPurgeConsumerToken}
			>
				Delete permanently
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
