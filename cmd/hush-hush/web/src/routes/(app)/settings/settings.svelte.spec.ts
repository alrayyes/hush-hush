import { beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { ConsumerTokenMetadata, TokenMetadata } from '#lib/api.js';
import { formatDate, formatExact, formatRecent } from '#lib/datetime.js';
import Settings from './+page.svelte';

// The page reads the address through $app/state, refreshes through
// $app/navigation and writes through #lib/api.js. All three are stood in for,
// so a test hands the page the tokens the server would send and sees what it
// shows and calls.
const stub = vi.hoisted(() => ({
	purgeToken: vi.fn(),
	purgeConsumerToken: vi.fn(),
	revokeToken: vi.fn(),
	revokeConsumerToken: vi.fn(),
	rotateToken: vi.fn(),
	extendToken: vi.fn(),
	extendConsumerToken: vi.fn(),
	rotateConsumerToken: vi.fn(),
	createConsumerToken: vi.fn(),
	listConsumerDirectory: vi.fn(),
	getRecoveryStatus: vi.fn(),
	replaceRecoveryPhrase: vi.fn(),
	invalidate: vi.fn(),
	goto: vi.fn(),
	url: new URL('http://localhost/settings'),
}));

vi.mock('$app/navigation', () => ({
	goto: stub.goto,
	invalidate: stub.invalidate,
}));
vi.mock('$app/state', () => ({
	page: {
		get url() {
			return stub.url;
		},
	},
}));
vi.mock('#lib/auth.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/auth.js')>()),
	replaceRecoveryPhrase: stub.replaceRecoveryPhrase,
}));
vi.mock('#lib/api.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api.js')>()),
	purgeToken: stub.purgeToken,
	purgeConsumerToken: stub.purgeConsumerToken,
	revokeToken: stub.revokeToken,
	revokeConsumerToken: stub.revokeConsumerToken,
	rotateToken: stub.rotateToken,
	extendToken: stub.extendToken,
	extendConsumerToken: stub.extendConsumerToken,
	rotateConsumerToken: stub.rotateConsumerToken,
	createConsumerToken: stub.createConsumerToken,
	listConsumerDirectory: stub.listConsumerDirectory,
	getRecoveryStatus: stub.getRecoveryStatus,
}));

const token = (overrides: Partial<TokenMetadata>): TokenMetadata => ({
	id: 'id',
	description: 'a token',
	owner: 'cli',
	created_at: '2026-01-01T00:00:00Z',
	expires_at: '2099-01-01T00:00:00Z',
	revoked: false,
	...overrides,
});

// An expiry long past by the browser's clock, on a token the server calls
// active: what a browser whose clock runs ahead sees (#536).
const live = token({
	id: 'live',
	description: 'live token',
	expires_at: '2020-01-01T00:00:00Z',
	status: 'active',
	allowed_actions: ['rotate', 'extend', 'revoke'],
});
const expired = token({
	id: 'expired',
	description: 'expired token',
	status: 'expired',
	allowed_actions: ['purge'],
});
const revoked = token({
	id: 'revoked',
	description: 'revoked token',
	revoked: true,
	status: 'revoked',
	allowed_actions: ['purge'],
});

const consumerToken = (
	overrides: Partial<ConsumerTokenMetadata>,
): ConsumerTokenMetadata => ({
	id: '0123456789abcdef',
	consumer: 'deploy-bot',
	description: 'a read token',
	created_at: '2026-01-01T00:00:00Z',
	expires_at: '2099-01-01T00:00:00Z',
	revoked: false,
	...overrides,
});
const liveConsumerToken = consumerToken({
	id: 'aaaaaaaaaaaaaaaa',
	description: 'live read token',
	expires_at: '2020-01-01T00:00:00Z',
	status: 'active',
	allowed_actions: ['rotate', 'extend', 'revoke'],
});
const deadConsumerToken = consumerToken({
	id: 'bbbbbbbbbbbbbbbb',
	description: 'dead read token',
	status: 'expired',
	allowed_actions: ['purge'],
});

const data = {
	// The layout's own fields, which the page's data type includes.
	environment: 'test',
	version: 'v1.2.3',
	healthy: true,
	authenticated: true,
	credentials: [],
	tokens: [live, expired, revoked],
	consumerTokens: [liveConsumerToken, deadConsumerToken],
};

beforeEach(() => {
	for (const value of Object.values(stub)) {
		if (typeof value === 'function') value.mockReset();
	}
	stub.url = new URL('http://localhost/settings');
	// The consumer picker reads the directory when it mounts.
	stub.listConsumerDirectory.mockResolvedValue([]);
	stub.getRecoveryStatus.mockResolvedValue({
		hasIdentity: true,
		createdAt: '2026-03-04T10:00:00Z',
	});
});

// Only the tab the address names is shown (#1149).
const showTab = (tab: string) => {
	stub.url = new URL(`http://localhost/settings?tab=${tab}`);
};

const row = (screen: Awaited<ReturnType<typeof render>>, name: RegExp) =>
	screen.getByRole('row', { name });

// alrayyes/hush-hush#1132: a revoked or expired token says so under its expiry
// date, so neither table spends a column on a word that reads Active on almost
// every row.
test.each([
	['tokens', /live token/],
	['consumer-tokens', /live read token/],
])('the %s table has no Status column', async (name, description) => {
	showTab(name);
	const screen = await render(Settings, { data });
	const table = row(screen, description).element().closest('table');
	const headers = [...(table?.querySelectorAll('th') ?? [])].map((th) =>
		th.textContent?.trim(),
	);

	expect(headers).not.toContain('Status');
	expect(headers).toContain('Expires');
});

// alrayyes/hush-hush#1483: a past time says how recent, then gives the date.
// Expires keeps its date (#1132). Each has the exact instant a press away.
test('token tables show Created and Last used as past times and Expires as a date', async () => {
	const used = token({
		id: 'used',
		description: 'used token',
		last_used_at: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
	});
	showTab('tokens');
	const screen = await render(Settings, {
		data: { ...data, tokens: [used] },
	});
	const cell = (label: string) =>
		row(screen, /used token/)
			.element()
			.querySelector(`td[data-label="${label}"] time`)
			?.textContent?.trim() ?? '';

	expect(cell('Created')).toBe(formatRecent(used.created_at, new Date()));
	expect(cell('Expires')).toBe(formatDate(used.expires_at));
	expect(cell('Last used')).toBe('3h ago');

	await row(screen, /used token/)
		.getByRole('button', {
			name: `${formatDate(used.expires_at)}, show exact time`,
		})
		.click();
	await expect
		.element(screen.getByText(formatExact(used.expires_at)))
		.toBeVisible();
});

test('a token the server calls active shows Rotate and Revoke, whatever the browser clock says', async () => {
	showTab('tokens');
	const screen = await render(Settings, { data });
	const live = row(screen, /live token/);

	await expect
		.element(live.getByRole('button', { name: /^Extend / }))
		.toBeVisible();
	// Rotate and Revoke wait in the "..." menu (#1353).
	await live.getByRole('button', { name: /^More actions for / }).click();
	await expect
		.element(screen.getByRole('menuitem', { name: 'Rotate' }))
		.toBeVisible();
	await expect
		.element(screen.getByRole('menuitem', { name: 'Revoke' }))
		.toBeVisible();
	await expect
		.element(live.getByRole('button', { name: 'Delete permanently' }))
		.not.toBeInTheDocument();
});

test('an expired token reads Expired and offers only Delete permanently', async () => {
	showTab('tokens');
	const screen = await render(Settings, { data });
	const expired = row(screen, /expired token/);

	await expect
		.element(expired.getByText('Expired', { exact: true }))
		.toBeVisible();
	await expect
		.element(expired.getByRole('button', { name: 'Delete permanently' }))
		.toBeVisible();
	await expect
		.element(expired.getByRole('button', { name: 'Rotate' }))
		.not.toBeInTheDocument();
	await expect
		.element(expired.getByRole('button', { name: 'Revoke' }))
		.not.toBeInTheDocument();
});

test('a revoked token reads Revoked and offers only Delete permanently', async () => {
	showTab('tokens');
	const screen = await render(Settings, { data });
	const revoked = row(screen, /revoked token/);

	await expect
		.element(revoked.getByText('Revoked', { exact: true }))
		.toBeVisible();
	await expect
		.element(revoked.getByRole('button', { name: 'Delete permanently' }))
		.toBeVisible();
	await expect
		.element(revoked.getByRole('button', { name: 'Rotate' }))
		.not.toBeInTheDocument();
});

test('Delete permanently asks first, then purges that token and reloads the page data', async () => {
	stub.purgeToken.mockResolvedValue(undefined);
	showTab('tokens');
	const screen = await render(Settings, { data });

	await row(screen, /expired token/)
		.getByRole('button', { name: 'Delete permanently' })
		.click();
	expect(stub.purgeToken).not.toHaveBeenCalled();
	const dialog = screen.getByRole('alertdialog', {
		name: 'Delete this token permanently?',
	});
	await expect
		.poll(() => dialog.element().textContent?.replace(/\s+/g, ' '))
		.toContain('Audit-log entries referencing it will show as unresolvable');
	await dialog.getByRole('button', { name: 'Delete permanently' }).click();

	await vi.waitFor(() =>
		expect(stub.purgeToken).toHaveBeenCalledWith('expired'),
	);
	await vi.waitFor(() =>
		expect(stub.invalidate).toHaveBeenCalledWith('app:settings'),
	);
});

test('a purge the server refuses is shown in the dialog and keeps it open', async () => {
	const { ApiError } = await import('#lib/api.js');
	stub.purgeToken.mockRejectedValue(
		new ApiError(
			409,
			'token must be revoked or expired before it can be purged',
		),
	);
	showTab('tokens');
	const screen = await render(Settings, { data });

	await row(screen, /expired token/)
		.getByRole('button', { name: 'Delete permanently' })
		.click();
	const dialog = screen.getByRole('alertdialog', {
		name: 'Delete this token permanently?',
	});
	await dialog.getByRole('button', { name: 'Delete permanently' }).click();

	const alert = dialog.getByRole('alert');
	await expect
		.poll(() => alert.element().textContent)
		.toContain('must be revoked or expired');
	expect(stub.invalidate).not.toHaveBeenCalled();
});

// The consumer token table is a second copy of the same markup (#536).
test('a consumer token the server calls active shows Rotate and Revoke, whatever the browser clock says', async () => {
	showTab('consumer-tokens');
	const screen = await render(Settings, { data });
	const live = row(screen, /live read token/);

	await expect
		.element(live.getByRole('button', { name: /^Extend / }))
		.toBeVisible();
	// Rotate and Revoke wait in the "..." menu (#1353).
	await live.getByRole('button', { name: /^More actions for / }).click();
	await expect
		.element(screen.getByRole('menuitem', { name: 'Rotate' }))
		.toBeVisible();
	await expect
		.element(screen.getByRole('menuitem', { name: 'Revoke' }))
		.toBeVisible();
	await expect
		.element(live.getByRole('button', { name: 'Delete permanently' }))
		.not.toBeInTheDocument();
});

test('an expired consumer token reads Expired and offers only Delete permanently', async () => {
	showTab('consumer-tokens');
	const screen = await render(Settings, { data });
	const dead = row(screen, /dead read token/);

	await expect
		.element(dead.getByText('Expired', { exact: true }))
		.toBeVisible();
	await expect
		.element(dead.getByRole('button', { name: 'Delete permanently' }))
		.toBeVisible();
	await expect
		.element(dead.getByRole('button', { name: 'Rotate' }))
		.not.toBeInTheDocument();
	await expect
		.element(dead.getByRole('button', { name: 'Revoke' }))
		.not.toBeInTheDocument();
});

// The phone cards are TokenCard, which the page hands a token and three
// handlers. TokenCard.svelte.spec.ts pins the card; these pin that the page
// wires each button to its own dialog and its own call, for the right kind of
// token.
const cardActions = [
	[
		'bearer',
		'Bearer token list',
		/live token/,
		'Rotate',
		'dialog',
		'Rotate this token?',
		'Rotate',
		'rotateToken',
		'live',
	],
	[
		'bearer',
		'Bearer token list',
		/live token/,
		'Revoke',
		'alertdialog',
		'Revoke this token?',
		'Revoke',
		'revokeToken',
		'live',
	],
	[
		'bearer',
		'Bearer token list',
		/expired token/,
		'Delete permanently',
		'alertdialog',
		'Delete this token permanently?',
		'Delete permanently',
		'purgeToken',
		'expired',
	],
	[
		'consumer',
		'Consumer token list',
		/live read token/,
		'Rotate',
		'dialog',
		'Rotate this token?',
		'Rotate',
		'rotateConsumerToken',
		'aaaaaaaaaaaaaaaa',
	],
	[
		'consumer',
		'Consumer token list',
		/live read token/,
		'Revoke',
		'alertdialog',
		'Revoke this token?',
		'Revoke',
		'revokeConsumerToken',
		'aaaaaaaaaaaaaaaa',
	],
	[
		'consumer',
		'Consumer token list',
		/dead read token/,
		'Delete permanently',
		'alertdialog',
		'Delete this token permanently?',
		'Delete permanently',
		'purgeConsumerToken',
		'bbbbbbbbbbbbbbbb',
	],
] as const;

test.each(cardActions)(
	'a %s token card: %s %#',
	async (kind, list, text, button, role, title, confirm, call, id) => {
		showTab(kind === 'bearer' ? 'tokens' : 'consumer-tokens');
		stub[call].mockResolvedValue({ ...live, value: 'raw' });
		const screen = await render(Settings, { data });
		const card = screen
			.getByRole('list', { name: list })
			.getByRole('listitem')
			.filter({ hasText: text });

		if (button === 'Rotate' || button === 'Revoke') {
			await card.getByRole('button', { name: /^More actions for / }).click();
			await screen.getByRole('menuitem', { name: button }).click();
		} else {
			await card.getByRole('button', { name: button }).click();
		}
		await screen
			.getByRole(role, { name: title })
			.getByRole('button', { name: confirm })
			.click();

		await vi.waitFor(() => expect(stub[call]).toHaveBeenCalledOnce());
		expect(stub[call].mock.calls[0]?.[0]).toBe(id);
	},
);

test.each([
	['tokens', 'Bearer token list', /expired token/],
	['consumer-tokens', 'Consumer token list', /dead read token/],
])('a %s card shows the status the server sent', async (name, list, text) => {
	showTab(name);
	const screen = await render(Settings, { data });
	const card = screen
		.getByRole('list', { name: list })
		.getByRole('listitem')
		.filter({ hasText: text });

	await expect.poll(() => card.element().textContent).toContain('Expired');

	if (name === 'consumer-tokens') {
		await expect
			.element(card.getByTestId('token-id'))
			.toHaveTextContent('bbbbbbbbbbbbbbbb');
	}
});

// alrayyes/Hush-Hush#896: the Settings lists page on their own, 10 at a time,
// each with its page in the address. Twelve of each kind push both past one
// page; the passkeys stay on one.
const pagerToken = (n: string) =>
	token({
		id: `bearer-${n}`,
		description: `pager bearer ${n}`,
		status: 'active',
		allowed_actions: ['rotate', 'revoke'],
	});
const pagerConsumerToken = (n: string) =>
	consumerToken({
		id: `consumer-${n.padStart(16, '0')}`,
		consumer: `pager-consumer-${n}`,
		description: `pager consumer ${n}`,
		status: 'active',
		allowed_actions: ['rotate', 'revoke'],
	});
const nn = Array.from({ length: 12 }, (_, i) => String(i).padStart(2, '0'));
const pagedData = {
	...data,
	tokens: nn.map(pagerToken),
	consumerTokens: nn.map(pagerConsumerToken),
};

const settingsPager = (
	screen: Awaited<ReturnType<typeof render>>,
	name: string,
) => screen.getByRole('navigation', { name });
const rowsLike = (screen: Awaited<ReturnType<typeof render>>, text: RegExp) =>
	screen.getByRole('row').filter({ hasText: text });

const pagedLists = [
	['tokens', 'Bearer tokens pages', /pager bearer/, 'token_page'],
	[
		'consumer-tokens',
		'Consumer tokens pages',
		/pager consumer/,
		'consumer_token_page',
	],
] as const;

test.each(pagedLists)(
	'the %s list shows 10 rows under its own pager',
	async (name, label, rows) => {
		showTab(name);
		const screen = await render(Settings, { data: pagedData });

		await expect
			.poll(() => settingsPager(screen, label).element().textContent)
			.toContain('Showing 1–10 of 12');
		await expect.poll(() => rowsLike(screen, rows).elements().length).toBe(10);
	},
);

test('a list that fits one page has no pager', async () => {
	const screen = await render(Settings, { data: pagedData });

	expect(settingsPager(screen, 'Passkeys pages').query()).toBeNull();
});

test.each(pagedLists)(
	'the %s list takes its page from its own parameter',
	async (name, label, rows, param) => {
		stub.url = new URL(`http://localhost/settings?tab=${name}&${param}=2`);
		const screen = await render(Settings, { data: pagedData });

		await expect
			.poll(() => settingsPager(screen, label).element().textContent)
			.toContain('Showing 11–12 of 12');
		await expect.poll(() => rowsLike(screen, rows).elements().length).toBe(2);
	},
);

test.each([
	['consumer-tokens', 'token_page', 'Consumer tokens pages'],
	['tokens', 'consumer_token_page', 'Bearer tokens pages'],
])(
	'the %s list stays on page 1 when %s moves another list',
	async (tab, param, label) => {
		stub.url = new URL(`http://localhost/settings?tab=${tab}&${param}=2`);
		const screen = await render(Settings, { data: pagedData });

		await expect
			.poll(() => settingsPager(screen, label).element().textContent)
			.toContain('Showing 1–10 of 12');
	},
);

test.each([
	[
		'bearer',
		'tab=tokens&consumer_token_page=2',
		'Bearer tokens pages',
		'Page 2',
		'/settings?tab=tokens&consumer_token_page=2&token_page=2',
	],
	[
		'consumer',
		'tab=consumer-tokens&token_page=2',
		'Consumer tokens pages',
		'Next',
		'/settings?tab=consumer-tokens&token_page=2&consumer_token_page=2',
	],
])(
	"the %s list's page links keep the other list's position",
	async (_kind, address, label, link, href) => {
		stub.url = new URL(`http://localhost/settings?${address}`);
		const screen = await render(Settings, { data: pagedData });

		await expect
			.element(settingsPager(screen, label).getByRole('link', { name: link }))
			.toHaveAttribute('href', href);
	},
);

test.each([
	['tokens', 'Bearer tokens pages'],
	['consumer-tokens', 'Consumer tokens pages'],
])('paging %s does not jump the page back to the top', async (name, label) => {
	showTab(name);
	const screen = await render(Settings, { data: pagedData });

	await expect
		.element(settingsPager(screen, label).getByRole('link', { name: 'Next' }))
		.toHaveAttribute('data-sveltekit-reset', 'false');
});

test.each([
	['token_page', 'Bearer tokens pages', 'tokens'],
	['consumer_token_page', 'Consumer tokens pages', 'consumer-tokens'],
])('a %s past the end shows the last page', async (param, label, name) => {
	stub.url = new URL(`http://localhost/settings?tab=${name}&${param}=99`);
	const screen = await render(Settings, { data: pagedData });

	await expect
		.poll(() => settingsPager(screen, label).element().textContent)
		.toContain('Showing 11–12 of 12');
});

test('filtered to one consumer, the list fits one page and shows no pager', async () => {
	stub.url = new URL('http://localhost/settings?consumer=pager-consumer-03');
	const screen = await render(Settings, { data: pagedData });

	await expect
		.poll(() => rowsLike(screen, /pager consumer/).elements().length)
		.toBe(1);
	expect(settingsPager(screen, 'Consumer tokens pages').query()).toBeNull();
});

test.each([
	['tokens', 'Bearer token list', 'Bearer tokens pages'],
	['consumer-tokens', 'Consumer token list', 'Consumer tokens pages'],
])('the %s phone cards page the same way', async (name, list, label) => {
	showTab(name);
	const screen = await render(Settings, { data: pagedData });
	const cards = screen.getByRole('list', { name: list }).getByRole('listitem');

	await expect.poll(() => cards.elements().length).toBe(10);
	await expect
		.poll(() => settingsPager(screen, label).element().textContent)
		.toContain('Page 1 of 2');
});

// alrayyes/hush-hush#537: the create dialog's lifetime field takes its default
// and limits from the API spec. The single-select picker (max 1, no key hint)
// and the repeat warning (#711) are the page's.
const openConsumerTokenDialog = async (
	screen: Awaited<ReturnType<typeof render>>,
) => {
	await screen.getByRole('button', { name: 'New consumer token' }).click();

	return screen.getByRole('dialog', { name: 'Create a consumer token' });
};
const pickConsumer = async (
	screen: Awaited<ReturnType<typeof render>>,
	name: string,
) => {
	await screen.getByLabelText('Consumer').fill(name);
	await screen.getByRole('option', { name: `Add "${name}"` }).click();
};

test('the lifetime defaults to 90 days, between 1 and 365, and says so', async () => {
	showTab('consumer-tokens');
	const screen = await render(Settings, { data });
	const dialog = await openConsumerTokenDialog(screen);

	const ttl = dialog.getByLabelText('Valid for (days)');
	await expect.element(ttl).toHaveValue(90);
	await expect.element(ttl).toHaveAttribute('min', '1');
	await expect.element(ttl).toHaveAttribute('max', '365');
	await expect
		.poll(() => dialog.element().textContent)
		.toContain('From 1 to 365 days.');
	await ttl.fill('366');
	expect((ttl.element() as HTMLInputElement).validity.rangeOverflow).toBe(true);
});

test('picking a consumer takes the picker away, with no key hint', async () => {
	showTab('consumer-tokens');
	const screen = await render(Settings, { data });
	const dialog = await openConsumerTokenDialog(screen);
	expect(
		(dialog.element().querySelector('button[type=submit]') as HTMLButtonElement)
			.disabled,
	).toBe(true);

	await pickConsumer(screen, 'ci-runner');

	await expect.poll(() => dialog.getByLabelText('Consumer').query()).toBeNull();
	expect(dialog.element().textContent).toContain('ci-runner');
	expect(dialog.element().textContent).not.toContain('(no key)');
	expect(
		(dialog.element().querySelector('button[type=submit]') as HTMLButtonElement)
			.disabled,
	).toBe(false);
});

test('repeating an active token warns, naming it, and Create becomes Create anyway', async () => {
	showTab('consumer-tokens');
	const screen = await render(Settings, {
		data: {
			...data,
			consumerTokens: [
				consumerToken({
					id: 'cccccccccccccccc',
					consumer: 'ci-runner',
					description: 'deploy read token',
					status: 'active',
					allowed_actions: ['rotate', 'revoke'],
				}),
			],
		},
	});
	const dialog = await openConsumerTokenDialog(screen);
	await pickConsumer(screen, 'ci-runner');
	expect(dialog.getByRole('alert').query()).toBeNull();

	await dialog.getByLabelText('Description').fill('deploy read token');

	await expect
		.poll(() => dialog.getByRole('alert').element().textContent)
		.toContain('ci-runner already has an active token');
	const alert = dialog.getByRole('alert').element();
	expect(alert.textContent).toContain('ID cccccccccccccccc');
	// A value that ticks inside an alert re-announces all of it (#1483 review).
	expect(alert.querySelector('time')).toBeNull();
	const created = dialog.getByText(/^Created/).element();
	expect(created.querySelector('time')?.getAttribute('datetime')).toBe(
		'2026-01-01T00:00:00Z',
	);
	await expect
		.element(dialog.getByRole('button', { name: 'Create anyway' }))
		.toBeVisible();
});

test('creating sends the consumer, description and lifetime, and shows the value once', async () => {
	stub.createConsumerToken.mockResolvedValue({
		...consumerToken({ id: 'dddddddddddddddd', consumer: 'ci-runner' }),
		value: 'hh_consumer_secret_value',
	});
	const writeText = vi.fn().mockResolvedValue(undefined);
	vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
	showTab('consumer-tokens');
	const screen = await render(Settings, { data });
	const dialog = await openConsumerTokenDialog(screen);
	await pickConsumer(screen, 'ci-runner');
	await dialog.getByLabelText('Description').fill('deploy read token');
	await dialog.getByLabelText('Valid for (days)').fill('30');

	await dialog.getByRole('button', { name: 'Create', exact: true }).click();

	await vi.waitFor(() =>
		expect(stub.createConsumerToken).toHaveBeenCalledWith(
			'ci-runner',
			'deploy read token',
			30 * 86_400,
		),
	);
	const created = screen.getByRole('dialog', { name: 'Token created' });
	await expect
		.element(created.getByLabelText('Token value'))
		.toHaveValue('hh_consumer_secret_value');
	await created.getByRole('button', { name: 'Copy token' }).click();
	await vi.waitFor(() =>
		expect(writeText).toHaveBeenCalledWith('hh_consumer_secret_value'),
	);
});

// #1405: the recovery phrase has its own tab, and the Passkeys tab carries no
// notice about it.
test('the Passkeys tab has no recovery notice', async () => {
	const screen = await render(Settings, { data });

	await expect
		.element(screen.getByRole('status').filter({ hasText: 'passkey' }))
		.toBeVisible();
	await expect
		.element(screen.getByRole('complementary', { name: 'Recovery phrase' }))
		.not.toBeInTheDocument();
	await expect
		.element(screen.getByText(/shown once, when you first registered/))
		.not.toBeInTheDocument();
});

test('the Recovery tab shows the recovery phrase card', async () => {
	showTab('recovery');
	const screen = await render(Settings, { data });

	await expect
		.element(screen.getByRole('heading', { name: 'Recovery phrase' }))
		.toBeVisible();
});

// An account that can't be recovered says so on the tab, whichever tab is open.
// Lets the status read and the render that follows it finish.
const settled = async () => {
	await vi.waitFor(() => expect(stub.getRecoveryStatus).toHaveBeenCalled());
	await new Promise((resolve) => setTimeout(resolve, 50));
};

test.each([
	['no phrase', { hasIdentity: false }, 'not set up'],
	['an older kind of phrase', { hasIdentity: true }, 'outdated'],
])('the Recovery tab is marked for %s', async (_name, status, marker) => {
	stub.getRecoveryStatus.mockResolvedValue(status);
	const screen = await render(Settings, { data });
	const tab = screen.getByRole('tab', { name: /^Recovery/ });

	await expect.poll(textOf(tab)).toContain(marker);
});

test.each([
	[
		'a working phrase',
		{ hasIdentity: true, createdAt: '2026-03-04T10:00:00Z' },
	],
	[
		'a used phrase',
		{
			hasIdentity: true,
			createdAt: '2026-03-04T10:00:00Z',
			lastRecoveryAt: '2026-04-05T10:00:00Z',
		},
	],
])('the Recovery tab has no marker for %s', async (_name, status) => {
	stub.getRecoveryStatus.mockResolvedValue(status);
	const screen = await render(Settings, { data });
	const tab = screen.getByRole('tab', { name: /^Recovery/ });

	await settled();
	expect(tab.element().textContent?.trim()).toBe('Recovery');
});

test('making a phrase clears the marker without a reload', async () => {
	showTab('recovery');
	let current: object = { hasIdentity: false };
	stub.getRecoveryStatus.mockImplementation(async () => current);
	stub.replaceRecoveryPhrase.mockImplementation(async () => {
		current = { hasIdentity: true, createdAt: '2026-03-04T10:00:00Z' };
		return 'one two three';
	});
	const screen = await render(Settings, { data });
	const tab = screen.getByRole('tab', { name: /^Recovery/ });
	await expect.poll(textOf(tab)).toContain('not set up');

	await screen
		.getByRole('button', { name: 'Create a recovery phrase' })
		.click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();

	await expect.poll(() => textOf(tab)()?.trim()).toBe('Recovery');
});

test('a retry that finds no phrase marks the tab', async () => {
	showTab('recovery');
	let online = false;
	stub.getRecoveryStatus.mockImplementation(async () => {
		if (!online) throw new Error('offline');
		return { hasIdentity: false };
	});
	const screen = await render(Settings, { data });
	const tab = screen.getByRole('tab', { name: /^Recovery/ });
	await expect
		.element(screen.getByRole('button', { name: 'Try again' }))
		.toBeVisible();

	online = true;
	await screen.getByRole('button', { name: 'Try again' }).click();

	await expect.poll(textOf(tab)).toContain('not set up');
});

test('the Recovery tab has no marker when the status cannot be read', async () => {
	stub.getRecoveryStatus.mockRejectedValue(new Error('offline'));
	const screen = await render(Settings, { data });
	const tab = screen.getByRole('tab', { name: /^Recovery/ });

	await settled();
	expect(tab.element().textContent?.trim()).toBe('Recovery');
});

test('a passkey card says when it was added, and "never" when it was not used', async () => {
	const screen = await render(Settings, {
		data: {
			...data,
			credentials: [
				{
					id: 'cred-1',
					nickname: 'laptop',
					created_at: '2026-01-01T00:00:00Z',
				},
			],
		},
	});

	const card = screen
		.getByRole('list', { name: 'Passkey list' })
		.getByRole('listitem');
	await expect.poll(() => card.element().textContent).toContain('Added');
	expect(card.element().textContent).toContain('Last used');
	expect(card.element().textContent).toMatch(/never/);
	expect(card.element().querySelector('time')).not.toBeNull();
});

// The Consumers directory links here with ?consumer=<name>.
test('a consumer filter shows as a chip, and its button takes it out of the address', async () => {
	stub.url = new URL(
		'http://localhost/settings?consumer=deploy-bot&consumer_token_page=2',
	);
	const screen = await render(Settings, { data });
	await expect
		.poll(() => screen.container.textContent)
		.toContain('consumer: deploy-bot');

	await screen.getByRole('button', { name: 'Remove consumer filter' }).click();

	await vi.waitFor(() => expect(stub.goto).toHaveBeenCalled());
	const [url, options] = stub.goto.mock.calls[0] ?? [];
	expect((url as URL).pathname).toBe('/settings');
	expect((url as URL).searchParams.has('consumer')).toBe(false);
	expect((url as URL).searchParams.has('consumer_token_page')).toBe(false);
	// Dropping the filter leaves the reader on the tab they were on.
	expect((url as URL).searchParams.get('tab')).toBe('consumer-tokens');
	expect(options).toEqual({ replace: true, reset: false });
});

test('rotating a consumer token shows the new value once, and Copy writes it', async () => {
	stub.rotateConsumerToken.mockResolvedValue({
		...liveConsumerToken,
		value: 'hh_rotated_value',
	});
	const writeText = vi.fn().mockResolvedValue(undefined);
	vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
	showTab('consumer-tokens');
	const screen = await render(Settings, { data });
	await screen
		.getByRole('list', { name: 'Consumer token list' })
		.getByRole('listitem')
		.filter({ hasText: /live read token/ })
		.getByRole('button', { name: /^More actions for / })
		.click();
	await screen.getByRole('menuitem', { name: 'Rotate' }).click();
	await screen
		.getByRole('dialog', { name: 'Rotate this token?' })
		.getByRole('button', { name: 'Rotate', exact: true })
		.click();

	const rotated = screen.getByRole('dialog', { name: 'Token rotated' });
	await expect
		.element(rotated.getByLabelText('Token value'))
		.toHaveValue('hh_rotated_value');
	await expect
		.poll(() => rotated.element().textContent)
		.toContain('shown once');
	await rotated.getByRole('button', { name: 'Copy token' }).click();
	await vi.waitFor(() =>
		expect(writeText).toHaveBeenCalledWith('hh_rotated_value'),
	);
});

test('deleting a dead consumer token permanently warns the audit log will not resolve it', async () => {
	showTab('consumer-tokens');
	const screen = await render(Settings, { data });
	await screen
		.getByRole('list', { name: 'Consumer token list' })
		.getByRole('listitem')
		.filter({ hasText: /dead read token/ })
		.getByRole('button', { name: 'Delete permanently' })
		.click();

	const dialog = screen.getByRole('alertdialog', {
		name: 'Delete this token permanently?',
	});
	await expect
		.poll(() => dialog.element().textContent?.replace(/\s+/g, ' '))
		.toContain('Audit-log entries referencing it will show as unresolvable');
});

// alrayyes/hush-hush#1149: one list at a time, picked by a tab the address
// remembers.
test.each([
	['', 'Passkeys'],
	['?tab=tokens', 'Bearer tokens'],
	['?tab=consumer-tokens', 'Consumer tokens'],
	['?tab=nonsense', 'Passkeys'],
])('the address "%s" shows only the %s panel', async (query, label) => {
	stub.url = new URL(`http://localhost/settings${query}`);
	const screen = await render(Settings, { data });

	await expect
		.element(screen.getByRole('tab', { name: label }))
		.toHaveAttribute('aria-selected', 'true');
	expect(screen.getByRole('tabpanel').all()).toHaveLength(1);
	await expect
		.element(screen.getByRole('tabpanel', { name: label }))
		.toBeVisible();
});

test('choosing a tab puts it in the address, asking to keep focus and scroll', async () => {
	const screen = await render(Settings, { data });

	await screen.getByRole('tab', { name: 'Bearer tokens' }).click();

	const [url, options] = stub.goto.mock.lastCall ?? [];
	expect(String(url)).toBe('/settings?tab=tokens');
	expect(options).toEqual({ replace: true, reset: false });
});

test('arrow keys, Home and End move between the tabs', async () => {
	showTab('tokens');
	const screen = await render(Settings, { data });
	const tab = (name: string) => screen.getByRole('tab', { name });

	(tab('Bearer tokens').element() as HTMLElement).focus();

	for (const [key, name, href] of [
		['{ArrowRight}', 'Consumer tokens', '/settings?tab=consumer-tokens'],
		['{ArrowRight}', 'Passkeys', '/settings'],
		['{ArrowLeft}', 'Consumer tokens', '/settings?tab=consumer-tokens'],
		['{Home}', 'Passkeys', '/settings'],
		['{End}', 'Consumer tokens', '/settings?tab=consumer-tokens'],
	] as const) {
		await userEvent.keyboard(key);

		await expect.element(tab(name)).toHaveFocus();
		expect(String(stub.goto.mock.lastCall?.[0])).toBe(href);
	}
});

// alrayyes/hush-hush#1131: the three Settings tables sort from their headers.
const sortable = {
	...data,
	credentials: [
		{ id: 'p1', nickname: 'bravo', created_at: '2026-01-01T00:00:00Z' },
		{
			id: 'p2',
			nickname: 'alpha',
			created_at: '2026-02-01T00:00:00Z',
			last_used_at: '2026-03-01T00:00:00Z',
		},
	],
	tokens: [
		token({ id: 't1', description: 'bravo', owner: 'zed' }),
		token({ id: 't2', description: 'alpha', owner: 'amy' }),
	],
	consumerTokens: [
		consumerToken({ id: 'c1', consumer: 'worker', description: 'bravo' }),
		consumerToken({ id: 'c2', consumer: 'backup', description: 'alpha' }),
	],
};
const firstColumn = (screen: { container: Element }) =>
	[
		...screen.container.querySelectorAll(
			'[role="tabpanel"]:not([hidden]) tbody tr td:first-child',
		),
	].map((cell) => cell.textContent?.trim());

test.each([
	['?passkey_sort=nickname', ['alpha', 'bravo']],
	['?passkey_sort=last_used&passkey_order=desc', ['alpha', 'bravo']],
	['?tab=tokens&token_sort=owner', ['alpha', 'bravo']],
	['?tab=tokens&token_sort=description&token_order=desc', ['bravo', 'alpha']],
	['?tab=consumer-tokens&consumer_token_sort=consumer', ['backup', 'worker']],
])('at %j the rows read %j', async (search, expected) => {
	stub.url = new URL(`http://localhost/settings${search}`);

	const screen = await render(Settings, { data: sortable });

	await expect.poll(() => firstColumn(screen)).toEqual(expected);
});

test.each([
	['', 'Passkeys', ['Nickname', 'Added', 'Last used'], 'passkey_sort'],
	[
		'?tab=tokens',
		'Bearer tokens',
		['Description', 'Owner', 'Created', 'Expires', 'Last used'],
		'token_sort',
	],
	[
		'?tab=consumer-tokens',
		'Consumer tokens',
		['Consumer', 'Description', 'Created', 'Expires', 'Last used'],
		'consumer_token_sort',
	],
])(
	'at %j the %s table sorts by every column but Actions',
	async (search, _, columns, param) => {
		stub.url = new URL(`http://localhost/settings${search}`);
		const screen = await render(Settings, { data: sortable });
		const header = (name: string) =>
			screen.getByRole('columnheader', { name, exact: true });

		expect(header('Actions').getByRole('button').query()).toBeNull();
		for (const name of columns) {
			await header(name).getByRole('button').click();

			expect(String(stub.goto.mock.lastCall?.[0])).toContain(
				`${param}=${name.toLowerCase().replace(' ', '_')}`,
			);
			expect(stub.goto.mock.lastCall?.[1]).toEqual({
				replace: true,
				reset: false,
			});
		}
	},
);

test.each([
	['', 'passkey', ['Nickname', 'Added', 'Last used']],
	[
		'tab=tokens&',
		'token',
		['Description', 'Owner', 'Created', 'Expires', 'Last used'],
	],
	[
		'tab=consumer-tokens&',
		'consumer_token',
		['Consumer', 'Description', 'Created', 'Expires', 'Last used'],
	],
])(
	'with ?%s the sorted %s header alone says its order',
	async (tab, prefix, columns) => {
		for (const name of columns) {
			const column = name.toLowerCase().replace(' ', '_');
			stub.url = new URL(
				`http://localhost/settings?${tab}${prefix}_sort=${column}&${prefix}_order=desc`,
			);
			const screen = await render(Settings, { data: sortable });

			const marked = [
				...screen.container.querySelectorAll(
					'[role="tabpanel"]:not([hidden]) th[aria-sort]',
				),
			].map((th) => [th.textContent?.trim(), th.getAttribute('aria-sort')]);

			expect(marked).toEqual([[name, 'descending']]);
			await screen.unmount();
		}
	},
);

// alrayyes/hush-hush#1237: the server refuses to delete the last passkey, so
// the page says so before anyone tries.
const passkeys = (...names: string[]) => ({
	...data,
	credentials: names.map((name) => ({
		id: name,
		nickname: name,
		created_at: '2026-01-01T00:00:00Z',
	})),
});

test('the only passkey cannot be deleted, and the button says why', async () => {
	const screen = await render(Settings, { data: passkeys('laptop') });

	const card = screen.getByRole('list', { name: 'Passkey list' });
	const remove = card.getByRole('button', { name: 'Delete' });
	await expect.element(remove).toBeDisabled();
	await expect
		.element(remove)
		.toHaveAccessibleDescription('Add another passkey first.');
});

test('the table row says the same about the only passkey', async () => {
	const screen = await render(Settings, { data: passkeys('laptop') });

	const remove = screen.container.querySelector<HTMLButtonElement>(
		'button[aria-describedby="last-passkey-row"]',
	);
	expect(remove?.disabled).toBe(true);
	expect(document.getElementById('last-passkey-row')?.textContent?.trim()).toBe(
		'Add another passkey first.',
	);
});

test('with two passkeys, either can be deleted', async () => {
	const screen = await render(Settings, { data: passkeys('laptop', 'phone') });

	const card = screen.getByRole('list', { name: 'Passkey list' });
	for (const button of card.getByRole('button', { name: 'Delete' }).all()) {
		await expect.element(button).toBeEnabled();
	}
	expect(screen.container.textContent).not.toContain(
		'Add another passkey first',
	);
});

// alrayyes/hush-hush#1253: on a narrow screen the row of tabs scrolls, so the
// page brings the tab the address names into view.
test('opening the page on the third tab scrolls that tab into view', async () => {
	const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
	showTab('consumer-tokens');
	const screen = await render(Settings, { data });
	const third = screen.getByRole('tab', { name: 'Consumer tokens' }).element();

	await expect.poll(() => scroll.mock.contexts).toContain(third);
	scroll.mockRestore();
});

// alrayyes/hush-hush#1251: warn from 30 days out, and count on the tab.
const inDays = (days: number) =>
	new Date(Date.now() + days * 86_400_000 + 3_600_000).toISOString();
const active = {
	status: 'active',
	allowed_actions: ['rotate', 'revoke'],
} satisfies Partial<TokenMetadata>;
const expiryData = {
	...data,
	tokens: [
		token({ ...active, id: 's', description: 'soon', expires_at: inDays(25) }),
		token({ ...active, id: 'f', description: 'far', expires_at: inDays(60) }),
		expired,
	],
	consumerTokens: [
		consumerToken({
			...active,
			id: '1111111111111111',
			description: 'soon read',
			expires_at: inDays(3),
		}),
		consumerToken({
			...active,
			id: '2222222222222222',
			description: 'sooner read',
			expires_at: inDays(2),
		}),
	],
};

test.each([
	['tokens', /soon/, 'Expires in 25 days'],
	['consumer-tokens', /soon read/, 'Expires in 3 days'],
])('the %s table warns with an icon and words', async (name, text, words) => {
	showTab(name);
	const screen = await render(Settings, { data: expiryData });
	const warning = row(screen, text).getByText(words);

	await expect.element(warning).toBeVisible();
	expect(warning.element().querySelector('svg')).not.toBeNull();
});

const textOf = (locator: { element: () => Element }) => () =>
	locator.element().textContent;

test('a token with more than 30 days has no warning', async () => {
	showTab('tokens');
	const screen = await render(Settings, { data: expiryData });
	const far = row(screen, /far/);

	await expect.poll(textOf(far)).toContain('60d left');
	expect(far.element().textContent).not.toContain('Expires in');
});

test('each token tab says how many of its tokens are expiring', async () => {
	const screen = await render(Settings, { data: expiryData });
	const tab = (name: RegExp) => textOf(screen.getByRole('tab', { name }));

	await expect.poll(tab(/^Bearer tokens/)).toContain('1 expiring');
	await expect.poll(tab(/^Consumer tokens/)).toContain('2 expiring');
	expect(tab(/^Passkeys/)()).not.toContain('expiring');
});

test('a tab with nothing expiring has no count', async () => {
	const screen = await render(Settings, { data });
	const tab = screen.getByRole('tab', { name: /^Bearer tokens/ });

	await expect.poll(textOf(tab)).toContain('Bearer tokens');
	expect(tab.element().textContent).not.toContain('expiring');
});

// #1246: each list says how many it holds, on one page or not.
test('a filtered token list says how many of all matched, and Clear all drops it', async () => {
	stub.url = new URL('http://localhost/settings?consumer=deploy-bot');
	const screen = await render(Settings, { data });
	const all = data.consumerTokens.length;
	const matched = data.consumerTokens.filter(
		(t) => t.consumer === 'deploy-bot',
	).length;

	await expect
		.element(screen.getByRole('status').filter({ hasText: 'consumer token' }))
		.toHaveTextContent(`${matched} of ${all} consumer tokens`);
	await screen.getByRole('button', { name: 'Clear all' }).click();

	await vi.waitFor(() => expect(stub.goto).toHaveBeenCalled());
	expect(
		(stub.goto.mock.lastCall?.[0] as URL | undefined)?.searchParams.has(
			'consumer',
		),
	).toBe(false);
});

test('the passkey list shows its count', async () => {
	stub.url = new URL('http://localhost/settings');
	const screen = await render(Settings, { data });
	const n = data.credentials.length;

	await expect
		.element(screen.getByRole('status').filter({ hasText: 'passkey' }))
		.toHaveTextContent(`${n} passkeys`);
});

// The Extend button opens its dialog and posts to that kind's endpoint
// (alrayyes/hush-hush#1353). The dialog itself is pinned in
// ExtendDialog.svelte.spec.ts.
test.each([
	['tokens', 'Bearer token list', /live token/, 'extendToken', 'live'],
	[
		'consumer-tokens',
		'Consumer token list',
		/live read token/,
		'extendConsumerToken',
		'aaaaaaaaaaaaaaaa',
	],
] as const)(
	'Extend on a %s card calls its own endpoint',
	async (tab, list, text, call, id) => {
		showTab(tab);
		stub[call].mockResolvedValue({ expires_at: '2030-05-05T00:00:00Z' });
		const screen = await render(Settings, { data });

		await screen
			.getByRole('list', { name: list })
			.getByRole('listitem')
			.filter({ hasText: text })
			.getByRole('button', { name: /^Extend / })
			.click();
		await screen
			.getByRole('dialog')
			.getByRole('button', { name: 'Extend', exact: true })
			.click();

		await vi.waitFor(() => expect(stub[call]).toHaveBeenCalledOnce());
		expect(stub[call].mock.calls[0]?.[0]).toBe(id);
	},
);
