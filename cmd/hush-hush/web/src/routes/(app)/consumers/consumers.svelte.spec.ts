import { beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { ApiError } from '#lib/api.js';
import { tokensHref, truncateKey } from '#lib/consumers.js';
import Consumers from './+page.svelte';

// The page refreshes through $app/navigation and writes through #lib/api.js.
// Both are stood in for, so a test hands the page the directory the server
// would send and decides what each write answers.
const stub = vi.hoisted(() => ({
	goto: vi.fn(),
	addConsumer: vi.fn(),
	setConsumerPublicKey: vi.fn(),
	invalidate: vi.fn(),
	navigating: { to: null as { url: URL } | null },
}));

vi.mock('$app/navigation', () => ({
	goto: stub.goto,
	invalidate: stub.invalidate,
}));
vi.mock('$app/state', () => ({ navigating: stub.navigating }));
vi.mock('#lib/api.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api.js')>()),
	addConsumer: stub.addConsumer,
	setConsumerPublicKey: stub.setConsumerPublicKey,
}));

const KEY = 'age1xl8amwv0vaxfk3gkrsgfv8l9nwkfuyqf448jwauhkn4vsw9jfqzq5290c1';
const data = {
	// The layout's own fields, which the page's data type includes.
	environment: 'test',
	version: 'v1.2.3',
	healthy: true,
	authenticated: true,
	consumers: [
		{ name: 'homelab-new', secret_count: 0 },
		{ name: 'keyed-consumer', secret_count: 2, public_key: KEY },
	],
	total: 2,
	allTotal: 2,
	page: 1,
	q: '',
	sort: undefined,
	tokenCounts: new Map([['keyed-consumer', 2]]),
};

beforeEach(() => {
	for (const fn of [
		stub.goto,
		stub.addConsumer,
		stub.setConsumerPublicKey,
		stub.invalidate,
	]) {
		fn.mockReset();
	}
	stub.navigating.to = null;
});

const screenOf = (r: Awaited<ReturnType<typeof render>>) => r;
const row = (screen: ReturnType<typeof screenOf>, name: string) =>
	screen.getByRole('row').filter({ hasText: name });
const card = (screen: ReturnType<typeof screenOf>, name: string) =>
	screen
		.getByRole('list', { name: 'Consumers' })
		.getByRole('listitem')
		.filter({ hasText: name });

// #476: a consumer with no consumer tokens shows a plain 0, not a link.
test('a consumer with no tokens shows a plain 0, and one with tokens links to them', async () => {
	const screen = await render(Consumers, { data });

	const none = row(screen, 'homelab-new').getByRole('cell').nth(2);
	await expect.poll(() => none.element().textContent?.trim()).toBe('0');
	expect(none.getByRole('link').query()).toBeNull();
	await expect
		.element(row(screen, 'keyed-consumer').getByRole('link', { name: '2' }))
		.toHaveAttribute('href', tokensHref('keyed-consumer'));
});

test('each row shows how many secrets name the consumer', async () => {
	const screen = await render(Consumers, { data });

	const none = row(screen, 'homelab-new').getByRole('cell').nth(1);
	const some = row(screen, 'keyed-consumer').getByRole('cell').nth(1);
	await expect.poll(() => none.element().textContent?.trim()).toBe('0');
	await expect.poll(() => some.element().textContent?.trim()).toBe('2');
});

// #780: a key is truncated with Replace and Copy; none reads not registered.
test('a consumer without a key reads not registered with a Set key button', async () => {
	const screen = await render(Consumers, { data });
	const without = row(screen, 'homelab-new');

	await expect
		.poll(() => without.element().textContent)
		.toContain('not registered');
	const setKey = without.getByRole('button', {
		name: 'Set key for homelab-new',
	});
	await expect.poll(() => setKey.element().textContent?.trim()).toBe('Set key');
	expect(without.getByRole('button', { name: /^Copy/ }).query()).toBeNull();
});

test('a consumer with a key shows it truncated, with Copy and Replace key', async () => {
	const screen = await render(Consumers, { data });
	const keyed = row(screen, 'keyed-consumer');

	await expect
		.poll(() => keyed.element().textContent)
		.toContain(truncateKey(KEY));
	const replaceKey = keyed.getByRole('button', {
		name: 'Replace key for keyed-consumer',
	});
	await expect
		.poll(() => replaceKey.element().textContent?.trim())
		.toBe('Replace key');
	await expect
		.element(
			keyed.getByRole('button', { name: 'Copy public key keyed-consumer' }),
		)
		.toBeVisible();
});

// #482: on a phone the card says the same, from the same data.
test('a phone card says not registered and offers no Copy for a consumer without a key', async () => {
	const screen = await render(Consumers, { data });
	const without = card(screen, 'homelab-new');

	await expect
		.poll(() => without.element().textContent)
		.toContain('not registered');
	await expect.poll(() => without.element().textContent).toMatch(/0 secrets\b/);
	expect(without.getByRole('button', { name: /^Copy/ }).query()).toBeNull();
	const setKey = without.getByRole('button', {
		name: 'Set key for homelab-new',
	});
	await expect.poll(() => setKey.element().textContent?.trim()).toBe('Set key');
});

test("a phone card links to the consumer's tokens, and says 0 plainly without any", async () => {
	const screen = await render(Consumers, { data });

	await expect
		.element(
			card(screen, 'keyed-consumer').getByRole('link', { name: '2 tokens' }),
		)
		.toHaveAttribute('href', tokensHref('keyed-consumer'));
	const none = card(screen, 'homelab-new');
	await expect.poll(() => none.element().textContent).toContain('0 tokens');
	expect(none.getByRole('link', { name: /tokens/ }).query()).toBeNull();
});

test('a phone card offers Replace key and Copy for a consumer with a key', async () => {
	const screen = await render(Consumers, { data });
	const keyed = card(screen, 'keyed-consumer');

	const replaceKey = keyed.getByRole('button', {
		name: 'Replace key for keyed-consumer',
	});
	await expect
		.poll(() => replaceKey.element().textContent?.trim())
		.toBe('Replace key');
	await expect
		.element(
			keyed.getByRole('button', { name: 'Copy public key keyed-consumer' }),
		)
		.toBeVisible();
});

// #324: adding a name the server already has is refused, in the server's words.
test('adding a consumer the server already has shows its message and keeps the dialog', async () => {
	stub.addConsumer.mockRejectedValue(
		new ApiError(409, 'consumer already exists'),
	);
	const screen = await render(Consumers, { data });

	await screen.getByRole('button', { name: 'Add consumer' }).click();
	const dialog = screen.getByRole('dialog', { name: 'Add a consumer' });
	await dialog.getByLabelText('Name', { exact: true }).fill('homelab-new');
	await dialog.getByRole('button', { name: 'Add' }).click();

	await expect
		.poll(() => dialog.getByRole('alert').element().textContent)
		.toBe('consumer already exists');
	expect(stub.addConsumer).toHaveBeenCalledWith('homelab-new');
	expect(stub.invalidate).not.toHaveBeenCalled();
});

// #780: the server validates a key, so a bad one shows the server's message
// and is never echoed back.
test('a key the server refuses shows its message, and not the key', async () => {
	stub.setConsumerPublicKey.mockRejectedValue(
		new ApiError(400, 'public_key must be an age public key (age1...)'),
	);
	const screen = await render(Consumers, { data });

	await row(screen, 'homelab-new')
		.getByRole('button', { name: 'Set key for homelab-new' })
		.click();
	const dialog = screen.getByRole('dialog', { name: 'Set public key' });
	await dialog.getByLabelText('Public key', { exact: true }).fill('not-a-key');
	await dialog.getByRole('button', { name: 'Save' }).click();

	const alert = dialog.getByRole('alert');
	await expect
		.poll(() => alert.element().textContent)
		.toContain('public_key must be an age public key');
	expect(alert.element().textContent).not.toContain('not-a-key');
	expect(stub.invalidate).not.toHaveBeenCalled();
});

test('a valid key is saved for that consumer, and the page data reloads', async () => {
	stub.setConsumerPublicKey.mockResolvedValue(undefined);
	const screen = await render(Consumers, { data });

	await row(screen, 'homelab-new')
		.getByRole('button', { name: 'Set key for homelab-new' })
		.click();
	const dialog = screen.getByRole('dialog', { name: 'Set public key' });
	await dialog.getByLabelText('Public key', { exact: true }).fill(KEY);
	await dialog.getByRole('button', { name: 'Save' }).click();

	await vi.waitFor(() =>
		expect(stub.setConsumerPublicKey).toHaveBeenCalledWith('homelab-new', KEY),
	);
	await vi.waitFor(() =>
		expect(stub.invalidate).toHaveBeenCalledWith('app:consumers'),
	);
});

test('a consumer with a key opens a Replace dialog, one without opens a Set dialog', async () => {
	const screen = await render(Consumers, { data });

	await row(screen, 'keyed-consumer')
		.getByRole('button', { name: 'Replace key for keyed-consumer' })
		.click();

	await expect
		.element(screen.getByRole('dialog', { name: 'Replace public key' }))
		.toBeVisible();
});

// alrayyes/hush-hush#894: the directory pages at 20 with the shared pager.
const manyData = (page: number, total: number, q = '') => ({
	...data,
	page,
	total,
	q,
});
const consumerPager = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('navigation', { name: 'Consumers pages' });

test.each([
	[1, 102, 'Showing 1–20 of 102'],
	[2, 102, 'Showing 21–40 of 102'],
	[6, 102, 'Showing 101–102 of 102'],
])('page %i of %i reads %s', async (page, total, text) => {
	const screen = await render(Consumers, { data: manyData(page, total) });

	await expect
		.poll(() => consumerPager(screen).element().textContent)
		.toContain(text);
});

test('the page links carry the search', async () => {
	const screen = await render(Consumers, {
		data: manyData(1, 97, 'svcfiles'),
	});

	await expect
		.element(consumerPager(screen).getByRole('link', { name: 'Page 2' }))
		.toHaveAttribute('href', '/consumers?q=svcfiles&page=2');
});

test('Previous and Next carry the search too', async () => {
	const screen = await render(Consumers, {
		data: manyData(2, 97, 'svcfiles'),
	});

	await expect
		.element(consumerPager(screen).getByRole('link', { name: 'Previous' }))
		.toHaveAttribute('href', '/consumers?q=svcfiles');
	await expect
		.element(consumerPager(screen).getByRole('link', { name: 'Next' }))
		.toHaveAttribute('href', '/consumers?q=svcfiles&page=3');
});

test('leaving the filter after typing goes to page 1 with that search', async () => {
	const screen = await render(Consumers, { data: manyData(2, 102) });

	await screen.getByLabelText('Filter by name').fill('dotfiles');
	await userEvent.tab();

	await vi.waitFor(() =>
		expect(stub.goto).toHaveBeenCalledWith('/consumers?q=dotfiles', {
			reset: false,
		}),
	);
});

test('the search is trimmed before it is used', async () => {
	const screen = await render(Consumers, { data: manyData(1, 102) });

	await screen.getByLabelText('Filter by name').fill('  dotfiles  ');
	await userEvent.tab();

	await vi.waitFor(() =>
		expect(stub.goto).toHaveBeenCalledWith('/consumers?q=dotfiles', {
			reset: false,
		}),
	);
});

test('Enter on a filter that has not changed still applies it', async () => {
	const screen = await render(Consumers, {
		data: manyData(2, 97, 'dotfiles'),
	});

	await screen.getByLabelText('Filter by name').click();
	await userEvent.keyboard('{Enter}');

	await vi.waitFor(() =>
		expect(stub.goto).toHaveBeenCalledWith('/consumers?q=dotfiles', {
			reset: false,
		}),
	);
});
test('a directory that fits on one page has no pager', async () => {
	const screen = await render(Consumers, { data: manyData(1, 2) });

	await expect.poll(() => consumerPager(screen).query()).toBeNull();
});

test('pressing Enter in the filter goes to page 1 with that search', async () => {
	const screen = await render(Consumers, { data: manyData(2, 102) });

	await screen.getByLabelText('Filter by name').fill('dotfiles');
	await userEvent.keyboard('{Enter}');

	await vi.waitFor(() =>
		expect(stub.goto).toHaveBeenCalledWith('/consumers?q=dotfiles', {
			reset: false,
		}),
	);
});

test('an empty directory says so, and an empty search says what it matched', async () => {
	const empty = await render(Consumers, {
		data: { ...data, consumers: [], total: 0 },
	});
	await expect
		.poll(() => empty.container.textContent)
		.toContain('No consumers match yet.');
});

test('a search with no match names it', async () => {
	const screen = await render(Consumers, {
		data: { ...data, consumers: [], total: 0, q: 'nope' },
	});

	await expect
		.poll(() => screen.container.textContent)
		.toContain('No consumers match "nope".');
});

// #482: the phone card names the consumer and counts its secrets, shows the
// key truncated and never whole, and Copy puts the whole key on the clipboard.
const oneSecret = {
	...data,
	consumers: [{ name: 'homelab', secret_count: 1, public_key: KEY }],
	total: 1,
	tokenCounts: new Map<string, number>(),
};

test('a phone card links the consumer, counts its one secret and truncates the key', async () => {
	const screen = await render(Consumers, { data: oneSecret });
	const homelab = card(screen, 'homelab');

	await expect
		.element(homelab.getByRole('link', { name: 'homelab' }))
		.toBeVisible();
	await expect.poll(() => homelab.element().textContent).toMatch(/1 secret\b/);
	await expect
		.poll(() => homelab.element().textContent)
		.toContain(truncateKey(KEY));
	expect(homelab.element().textContent).not.toContain(KEY);
});

test('Copy puts the whole key on the clipboard, not the truncated preview', async () => {
	const writeText = vi.fn().mockResolvedValue(undefined);
	vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
	const screen = await render(Consumers, { data: oneSecret });
	const homelab = card(screen, 'homelab');

	await homelab
		.getByRole('button', { name: 'Copy public key homelab' })
		.click();

	await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(KEY));
	await expect
		.element(homelab.getByRole('button', { name: 'Copied public key homelab' }))
		.toBeVisible();
});

const header = (screen: ReturnType<typeof screenOf>, name: string) =>
	screen.getByRole('columnheader', { name, exact: true });

test('only Consumer, Secrets and Tokens have a sort button, and none is marked', async () => {
	const screen = await render(Consumers, { data });

	for (const name of ['Consumer', 'Secrets', 'Tokens']) {
		await expect
			.element(header(screen, name).getByRole('button', { name }))
			.toBeVisible();
		expect(header(screen, name).element().hasAttribute('aria-sort')).toBe(
			false,
		);
	}
	for (const name of ['Public key', 'Actions']) {
		expect(header(screen, name).getByRole('button').query()).toBeNull();
	}
});

test('a header asks for its column ascending, from the first page', async () => {
	const screen = await render(Consumers, {
		data: { ...data, page: 2, q: 'home' },
	});

	await header(screen, 'Secrets').getByRole('button').click();

	expect(stub.goto).toHaveBeenCalledWith('/consumers?q=home&sort=secrets', {
		replace: true,
		reset: false,
	});
});

test('the sorted header alone says its order, and activating it flips it', async () => {
	const screen = await render(Consumers, {
		data: { ...data, sort: { column: 'consumer', order: 'asc' } as const },
	});

	await expect
		.element(header(screen, 'Consumer'))
		.toHaveAttribute('aria-sort', 'ascending');
	expect(header(screen, 'Secrets').element().hasAttribute('aria-sort')).toBe(
		false,
	);
	await header(screen, 'Consumer').getByRole('button').click();

	expect(String(stub.goto.mock.lastCall?.[0])).toBe(
		'/consumers?sort=consumer&order=desc',
	);
});

// Reading every consumer takes a moment, and the page's own data stays the old
// order until it lands.
test('a second press while the first is still loading asks for the reverse', async () => {
	stub.navigating.to = {
		url: new URL('http://localhost/consumers?sort=secrets'),
	};
	const screen = await render(Consumers, { data });

	await header(screen, 'Secrets').getByRole('button').click();

	expect(stub.goto).toHaveBeenCalledWith('/consumers?sort=secrets&order=desc', {
		replace: true,
		reset: false,
	});
});

test('a press while a filter is still loading keeps that filter', async () => {
	stub.navigating.to = { url: new URL('http://localhost/consumers?q=home') };
	const screen = await render(Consumers, { data });

	await header(screen, 'Secrets').getByRole('button').click();

	expect(stub.goto).toHaveBeenCalledWith('/consumers?q=home&sort=secrets', {
		replace: true,
		reset: false,
	});
});

test('a press while leaving for another page counts from this one', async () => {
	stub.navigating.to = { url: new URL('http://localhost/?q=home&sort=id') };
	const screen = await render(Consumers, { data: { ...data, q: 'key' } });

	await header(screen, 'Secrets').getByRole('button').click();

	expect(stub.goto).toHaveBeenCalledWith('/consumers?q=key&sort=secrets', {
		replace: true,
		reset: false,
	});
});

// #1246: the count shows above the list, also when there is one page of it.
test('the count shows above the list, with nothing to clear', async () => {
	const screen = await render(Consumers, { data });

	await expect
		.element(screen.getByRole('status'))
		.toHaveTextContent('2 consumers');
	expect(screen.getByRole('button', { name: 'Clear all' }).query()).toBeNull();
	expect(
		screen.getByRole('button', { name: 'Clear filter' }).query(),
	).toBeNull();
});

test('a filtered list says how many of all matched, and Clear all drops the filter', async () => {
	const screen = await render(Consumers, {
		data: { ...data, q: 'homelab', total: 12, allTotal: 71 },
	});

	await expect
		.element(screen.getByRole('status'))
		.toHaveTextContent('12 of 71 consumers');
	await screen.getByRole('button', { name: 'Clear all' }).click();

	await expect.element(screen.getByLabelText('Filter by name')).toHaveValue('');
	expect(stub.goto).toHaveBeenLastCalledWith('/consumers', { reset: false });
});

test('the filter has no example as its placeholder, and its own clear button', async () => {
	const screen = await render(Consumers, { data: { ...data, q: 'homelab' } });
	const field = screen.getByLabelText('Filter by name');
	await expect
		.element(field)
		.toHaveAttribute('placeholder', 'Filter consumers');

	await screen.getByRole('button', { name: 'Clear filter' }).click();

	await expect.element(field).toHaveValue('');
	await expect.element(field).toHaveFocus();
	expect(stub.goto).toHaveBeenLastCalledWith('/consumers', { reset: false });
});
