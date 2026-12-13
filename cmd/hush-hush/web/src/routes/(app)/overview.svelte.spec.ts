import * as age from 'age-encryption';
import { beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ApiError } from '#lib/api.js';
import Overview from './+page.svelte';

// The page reads the URL through $app/state and navigates through
// $app/navigation. Both are stood in for, so a test can set the address it
// loads at and see where the page sends the reader.
const router = vi.hoisted(() => ({
	url: new URL('http://localhost/'),
	navigating: { to: null as { url: URL } | null },
	goto: vi.fn(),
	invalidate: vi.fn(),
}));

vi.mock('$app/navigation', () => ({
	goto: router.goto,
	invalidate: router.invalidate,
}));
vi.mock('$app/state', () => ({
	navigating: router.navigating,
	page: {
		get url() {
			return router.url;
		},
	},
}));

// What the dialogs fetch and delete by is the API's; a test reads which id the
// page asked for.
const api = vi.hoisted(() => ({
	getObjectValue: vi.fn(),
	deleteObject: vi.fn(),
	createObject: vi.fn(),
	updateObject: vi.fn(),
	patchObject: vi.fn(),
	listConsumerDirectory: vi.fn(),
}));
vi.mock('#lib/api.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api.js')>()),
	getObjectValue: api.getObjectValue,
	deleteObject: api.deleteObject,
	createObject: api.createObject,
	updateObject: api.updateObject,
	patchObject: api.patchObject,
	listConsumerDirectory: api.listConsumerDirectory,
}));

const objects = Array.from({ length: 21 }, (_, i) => ({
	id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
	slug: `paging_${String(i).padStart(2, '0')}`,
	used_by: [],
	tags: [],
	created_at: '2026-01-01T00:00:00Z',
	updated_at: '2026-01-01T00:00:00Z',
}));
const data = {
	// The layout's own fields, which the page's data type includes.
	environment: 'test',
	version: 'v1.2.3',
	healthy: true,
	authenticated: true,
	objects,
	total: 21,
	filters: { usedBy: [] },
	ownerPublicKey: undefined,
};

beforeEach(() => {
	router.goto.mockReset();
	api.getObjectValue.mockReset();
	api.deleteObject.mockReset();
	api.createObject.mockReset();
	api.updateObject.mockReset();
	api.patchObject.mockReset();
	api.listConsumerDirectory.mockReset();
	// The consumer picker reads the directory when the create dialog opens.
	api.listConsumerDirectory.mockResolvedValue([]);
	router.url = new URL('http://localhost/');
	router.navigating.to = null;
});

// alrayyes/hush-hush#893: narrowing the list sends the reader back to page 1,
// and loading a page, which is the first run of the same effect, keeps it.
test('loading page 2 keeps page 2', async () => {
	router.url = new URL('http://localhost/?page=2');

	// Time is the test's: a reset deferred by a timer or a frame after the page
	// mounts would otherwise land after the assertion and pass it.
	vi.useFakeTimers({ toFake: ['setTimeout', 'requestAnimationFrame'] });
	try {
		await render(Overview, { data });
		await vi.advanceTimersByTimeAsync(1000);

		expect(router.goto).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

test('loading page 2 shows the second page', async () => {
	router.url = new URL('http://localhost/?page=2');

	const screen = await render(Overview, { data });

	const pager = screen.getByRole('navigation', { name: 'Secrets pages' });
	await expect
		.poll(() => pager.element().textContent)
		.toMatch(/Showing 21–21 of 21/);
});

const replaced = { replace: true, reset: false };

// alrayyes/hush-hush#1247: the text and tag filters live in the address too,
// so a reload keeps them.
test('searching from page 2 puts the text in the address, from page 1', async () => {
	router.url = new URL('http://localhost/?page=2');
	const screen = await render(Overview, { data });

	await screen
		.getByRole('searchbox', { name: 'Filter secrets' })
		.fill('paging_');

	await vi.waitFor(() =>
		expect(router.goto).toHaveBeenLastCalledWith('/?q=paging_', replaced),
	);
});

test('a text filter in the address is applied and shown', async () => {
	router.url = new URL('http://localhost/?q=paging_03');
	const screen = await render(Overview, { data });

	await expect
		.element(screen.getByRole('searchbox', { name: 'Filter secrets' }))
		.toHaveValue('paging_03');
	expect(cards(screen).elements()).toHaveLength(1);
	expect(router.goto).not.toHaveBeenCalled();
});

test('a tag in the address presses its pill and opens the filters', async () => {
	router.url = new URL('http://localhost/?tag=backup');
	const screen = await render(Overview, { data: tagData });

	await expect
		.element(pill(screen, 'backup (1)'))
		.toHaveAttribute('aria-pressed', 'true');
	await expect
		.element(screen.getByRole('button', { name: /^Filters/ }))
		.toHaveAttribute('aria-expanded', 'true');
	expect(cards(screen).elements()).toHaveLength(1);
});

test('the pager and sort keep the text and tag', async () => {
	router.url = new URL('http://localhost/?q=paging&tag=x');
	const screen = await render(Overview, { data });

	await expect
		.element(screen.getByRole('link', { name: 'Page 2' }))
		.toHaveAttribute('href', '/?q=paging&tag=x&page=2');
	await screen
		.getByRole('columnheader', { name: 'Id', exact: true })
		.getByRole('button')
		.click();
	expect(router.goto).toHaveBeenLastCalledWith(
		'/?q=paging&tag=x&sort=id',
		replaced,
	);
});

test('there is no Apply button', async () => {
	const screen = await render(Overview, { data: tagData });
	await screen.getByRole('button', { name: /^Filters/ }).click();

	await expect.element(screen.getByLabelText('Updated since')).toBeVisible();
	expect(
		screen.getByRole('button', { name: 'Apply filters' }).query(),
	).toBeNull();
});

test.each([
	['Created since', '/?created_since=2025-01-02'],
	['Updated since', '/?updated_since=2025-01-02'],
])('choosing %s applies at once', async (label, href) => {
	const screen = await render(Overview, { data: tagData });
	await screen.getByRole('button', { name: /^Filters/ }).click();

	await screen.getByLabelText(label).fill('2025-01-02');

	await vi.waitFor(() =>
		expect(router.goto).toHaveBeenLastCalledWith(href, replaced),
	);
});

test('typing builds on a change that is still loading', async () => {
	router.navigating.to = {
		url: new URL('http://localhost/?used_by=ci&sort=id'),
	};
	const screen = await render(Overview, { data });

	await screen.getByRole('searchbox', { name: 'Filter secrets' }).fill('x');

	await vi.waitFor(() =>
		expect(router.goto).toHaveBeenLastCalledWith(
			'/?used_by=ci&q=x&sort=id',
			replaced,
		),
	);
});

// Typing a year reports 0002, 0020 and 0202 on the way to 2025.
test('a date with a half typed year waits', async () => {
	const screen = await render(Overview, { data: tagData });
	await screen.getByRole('button', { name: /^Filters/ }).click();

	await screen.getByLabelText('Updated since').fill('0202-01-02');

	expect(router.goto).not.toHaveBeenCalled();
});

test('choosing a creator applies at once', async () => {
	const screen = await render(Overview, { data: tagData });
	await screen.getByRole('button', { name: /^Filters/ }).click();

	await screen.getByLabelText('Created by').selectOptions('admin');

	await vi.waitFor(() =>
		expect(router.goto).toHaveBeenLastCalledWith(
			'/?created_by=admin',
			replaced,
		),
	);
});

test('adding a consumer applies at once', async () => {
	const screen = await render(Overview, { data: tagData });
	await screen.getByRole('button', { name: /^Filters/ }).click();

	const box = screen.getByRole('combobox', { name: 'Used by any of' });
	await box.fill('acme');
	await screen.getByRole('option', { name: 'Add "acme"' }).click();

	await vi.waitFor(() =>
		expect(router.goto).toHaveBeenLastCalledWith('/?used_by=acme', replaced),
	);
});

test('picking a tag from page 2 puts it in the address, from page 1', async () => {
	router.url = new URL('http://localhost/?page=2');
	const tagged = {
		...data,
		objects: objects.map((o) => ({ ...o, tags: ['paging'] })),
	};
	const screen = await render(Overview, { data: tagged });

	await screen
		.getByRole('group', { name: 'Filter by tag' })
		.getByRole('button', { name: 'paging (21)' })
		.click();

	await vi.waitFor(() =>
		expect(router.goto).toHaveBeenCalledWith('/?tag=paging', {
			replace: true,
			replace: true,
			replace: true,
			reset: false,
		}),
	);
});

// alrayyes/hush-hush#522: the list shows each secret's tags and filters by
// one. The three tagged secrets sit among two untagged ones.
let secretCount = 0;
const secret = (slug: string, tags: string[]) => ({
	id: `10000000-0000-4000-8000-${String(secretCount++).padStart(12, '0')}`,
	slug,
	used_by: [],
	tags,
	created_at: '2026-01-01T00:00:00Z',
	updated_at: '2026-01-02T00:00:00Z',
	created_by: { type: 'session', id: 'user-1' },
	// Updated by someone else, so a card that names the creator twice shows.
	updated_by: { type: 'token', id: 'tok-9' },
});
const tagData = {
	...data,
	objects: [
		secret('plain_one', []),
		secret('plain_two', []),
		secret('tagged_one', ['prod', 'homelab']),
		secret('tagged_two', ['prod']),
		secret('tagged_three', ['backup']),
	],
};

const cards = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('list', { name: 'Secrets' }).getByRole('listitem');
const pill = (screen: Awaited<ReturnType<typeof render>>, name: string) =>
	screen
		.getByRole('group', { name: 'Filter by tag' })
		.getByRole('button', { name });

test("a card lists the secret's own tags", async () => {
	const screen = await render(Overview, { data: tagData });

	const tags = cards(screen)
		.filter({ hasText: 'tagged_one' })
		.getByTestId('tag');
	await expect
		.poll(() =>
			tags
				.elements()
				.map((tag) => tag.textContent?.trim())
				.sort(),
		)
		.toEqual(['homelab', 'prod']);
});

test('a card says who last updated the secret, and leaves creation out', async () => {
	const screen = await render(Overview, { data: tagData });

	const card = cards(screen).filter({ hasText: 'tagged_three' });
	await expect
		.poll(() => card.element().textContent?.replace(/\s+/g, ' '))
		.toMatch(/Updated .+ by token:tok-9/);
	// alrayyes/hush-hush#1235: the secret page is where that date belongs.
	expect(card.element().textContent).not.toContain('Created');
});

// alrayyes/hush-hush#1248: one colour per tag, and it is the same in the
// filter row and the list.
test('a tag has the same colour dot on its pill and on a card', async () => {
	const screen = await render(Overview, { data: tagData });
	const dot = (el: Element) =>
		el.querySelector('[data-testid="tag-dot"]')?.className;
	const onCard = cards(screen)
		.filter({ hasText: 'tagged_three' })
		.getByTestId('tag');

	await expect.element(onCard).toBeVisible();
	expect(dot(onCard.element())).toBeDefined();
	expect(dot(onCard.element())).toBe(dot(pill(screen, 'backup (1)').element()));
});

test('a tag has its colour dot in the table too', async () => {
	const screen = await render(Overview, { data: tagData });

	await expect
		.poll(
			() =>
				screen.container.querySelectorAll('tbody [data-testid="tag-dot"]')
					.length,
		)
		.toBe(4);
});

// The pressed pill is marked by a tick, not by the primary button's fill.
test('the pressed pill is ticked and not filled like a primary button', async () => {
	const screen = await render(Overview, { data: tagData });
	await pill(screen, 'prod (2)').click();

	const tick = '[data-testid="tag-tick"]';
	await expect
		.poll(() => pill(screen, 'prod (2)').element().querySelector(tick))
		.not.toBeNull();
	expect(pill(screen, 'All (5)').element().querySelector(tick)).toBeNull();
	expect(pill(screen, 'prod (2)').element().className).not.toContain(
		'bg-primary',
	);
});

test('the pills read All, then each tag by how many secrets carry it', async () => {
	const screen = await render(Overview, { data: tagData });

	const pills = screen
		.getByRole('group', { name: 'Filter by tag' })
		.getByRole('button');
	await expect
		.poll(() => pills.elements().map((p) => p.textContent?.trim()))
		.toEqual(['All (5)', 'prod (2)', 'backup (1)', 'homelab (1)']);
	// Nothing is picked yet, so All is the one pressed.
	await expect
		.element(pill(screen, 'All (5)'))
		.toHaveAttribute('aria-pressed', 'true');
	await expect
		.element(pill(screen, 'prod (2)'))
		.toHaveAttribute('aria-pressed', 'false');
});

test('picking a tag shows only its secrets and marks the pill pressed', async () => {
	const screen = await render(Overview, { data: tagData });

	await pill(screen, 'prod (2)').click();

	await expect
		.element(pill(screen, 'prod (2)'))
		.toHaveAttribute('aria-pressed', 'true');
	await expect
		.element(pill(screen, 'All (5)'))
		.toHaveAttribute('aria-pressed', 'false');
	await expect.poll(() => cards(screen).elements().length).toBe(2);
});

test('a tag and the search box both apply', async () => {
	const screen = await render(Overview, { data: tagData });

	await pill(screen, 'prod (2)').click();
	await screen
		.getByRole('searchbox', { name: 'Filter secrets' })
		.fill('tagged_two');

	await expect.poll(() => cards(screen).elements().length).toBe(1);

	// A secret the search matches but the tag doesn't stays out.
	await screen
		.getByRole('searchbox', { name: 'Filter secrets' })
		.fill('tagged_three');
	await expect.poll(() => cards(screen).elements().length).toBe(0);
});

test('All brings every secret back', async () => {
	const screen = await render(Overview, { data: tagData });

	await pill(screen, 'prod (2)').click();
	await expect.poll(() => cards(screen).elements().length).toBe(2);
	await pill(screen, 'All (5)').click();

	await expect.poll(() => cards(screen).elements().length).toBe(5);
});

// alrayyes/hush-hush#893 and #897: the table pages 20 at a time by default, the
// page and the rows per page are the URL's, and the size can be chosen.
const pager = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('navigation', { name: 'Secrets pages' });
const sizeSelect = (screen: Awaited<ReturnType<typeof render>>) =>
	pager(screen).getByRole('combobox', { name: 'Rows per page' });

test('page 1 shows the first 20 of 21 and links Next to page 2', async () => {
	const screen = await render(Overview, { data });

	await expect
		.poll(() => pager(screen).element().textContent)
		.toMatch(/Showing 1–20 of 21/);
	await expect.poll(() => cards(screen).elements().length).toBe(20);
	await expect
		.element(pager(screen).getByRole('link', { name: 'Next' }))
		.toHaveAttribute('href', '/?page=2');
});

test('page 2 shows the one that is left', async () => {
	router.url = new URL('http://localhost/?page=2');
	const screen = await render(Overview, { data });

	await expect.poll(() => cards(screen).elements().length).toBe(1);
	await expect
		.poll(() => cards(screen).first().element().textContent)
		.toContain('paging_20');
});

test('a page past the end shows the last one', async () => {
	router.url = new URL('http://localhost/?page=99');
	const screen = await render(Overview, { data });

	await expect
		.poll(() => pager(screen).element().textContent)
		.toMatch(/Showing 21–21 of 21/);
	await expect.poll(() => cards(screen).elements().length).toBe(1);
});

test('the rows-per-page menu offers 20, 50 and 100', async () => {
	const screen = await render(Overview, { data });

	await sizeSelect(screen).click();

	const options = screen.getByRole('listbox').getByRole('option');
	await expect
		.poll(() => options.elements().map((o) => o.textContent?.trim()))
		.toEqual(['20', '50', '100']);
});

test('picking 50 asks for ?size=50 from page 1', async () => {
	router.url = new URL('http://localhost/?page=2');
	const screen = await render(Overview, { data });

	await sizeSelect(screen).click();
	await screen.getByRole('option', { name: '50', exact: true }).click();

	await vi.waitFor(() =>
		expect(router.goto).toHaveBeenCalledWith('/?size=50', { reset: false }),
	);
});

test('at size 50 everything is on one page, and the selector stays to undo it', async () => {
	router.url = new URL('http://localhost/?size=50');
	const screen = await render(Overview, { data });

	await expect.poll(() => cards(screen).elements().length).toBe(21);
	await expect
		.poll(() => pager(screen).element().textContent)
		.toMatch(/Showing 1–21 of 21/);
	await expect.element(sizeSelect(screen)).toHaveTextContent('50');
	await expect
		.element(pager(screen).getByRole('link', { name: 'Next' }))
		.not.toBeInTheDocument();
});

test('picking 20 again drops the size from the address', async () => {
	router.url = new URL('http://localhost/?size=50');
	const screen = await render(Overview, { data });

	await sizeSelect(screen).click();
	await screen.getByRole('option', { name: '20', exact: true }).click();

	await vi.waitFor(() =>
		expect(router.goto).toHaveBeenCalledWith('/', { reset: false }),
	);
});

// The pager's links carry the chosen size, so paging at 50 stays at 50. The
// fixture needs more than 50 rows for a second page to exist at that size.
const manySecrets = Array.from({ length: 51 }, (_, i) =>
	secret(`many_${String(i).padStart(2, '0')}`, []),
);

test('at size 50 Next keeps the size', async () => {
	router.url = new URL('http://localhost/?size=50');
	const screen = await render(Overview, {
		data: { ...data, objects: manySecrets },
	});

	await expect
		.poll(() => pager(screen).element().textContent)
		.toMatch(/Showing 1–50 of 51/);
	await expect
		.element(pager(screen).getByRole('link', { name: 'Next' }))
		.toHaveAttribute('href', '/?page=2&size=50');
});

test('at size 50 on page 2 Previous goes to page 1 and keeps the size', async () => {
	router.url = new URL('http://localhost/?page=2&size=50');
	const screen = await render(Overview, {
		data: { ...data, objects: manySecrets },
	});

	await expect
		.poll(() => pager(screen).element().textContent)
		.toMatch(/Showing 51–51 of 51/);
	await expect
		.element(pager(screen).getByRole('link', { name: 'Previous' }))
		.toHaveAttribute('href', '/?size=50');
});

test('at size 100 Next carries 100, not a size the test happened to use before', async () => {
	router.url = new URL('http://localhost/?size=100');
	const hundredAndOne = Array.from({ length: 101 }, (_, i) =>
		secret(`hundred_${String(i).padStart(3, '0')}`, []),
	);
	const screen = await render(Overview, {
		data: { ...data, objects: hundredAndOne },
	});

	await expect
		.poll(() => pager(screen).element().textContent)
		.toMatch(/Showing 1–100 of 101/);
	await expect
		.element(pager(screen).getByRole('link', { name: 'Next' }))
		.toHaveAttribute('href', '/?page=2&size=100');
});

// alrayyes/hush-hush#670: one name can hold a value per consumer, each under its
// own id. Which variant a row is, and that its buttons act on that one and not
// the name, are the page's; the conflict a duplicate consumer raises is the
// server's message (conflict_message_test.go), shown as it comes.
const variantA = {
	...secret('release_token', []),
	id: '20000000-0000-4000-8000-00000000000a',
	used_by: ['consumer_a'],
};
const variantD = {
	...secret('release_token', []),
	id: '20000000-0000-4000-8000-00000000000d',
	used_by: ['consumer_d'],
};
const variantData = { ...data, objects: [variantA, variantD] };
const variantCard = (
	screen: Awaited<ReturnType<typeof render>>,
	consumer: string,
) => cards(screen).filter({ hasText: consumer });

// Picks an item from a card's More menu, which renders outside the card.
const fromMenu = async (
	screen: Awaited<ReturnType<typeof render>>,
	card: ReturnType<typeof variantCard>,
	item: string,
) => {
	await card.getByRole('button', { name: /^More actions for / }).click();
	await screen.getByRole('menuitem', { name: item }).click();
};

test('View opens the variant it was clicked on and fetches that id', async () => {
	api.getObjectValue.mockResolvedValue('c2VhbGVk');
	const screen = await render(Overview, { data: variantData });

	await fromMenu(
		screen,
		variantCard(screen, 'consumer_d'),
		'View sealed value',
	);

	const dialog = screen.getByRole('dialog', { name: 'release_token' });
	await expect
		.poll(() => dialog.element().textContent)
		.toContain('Variant for consumer_d');
	await expect
		.poll(() => dialog.getByRole('listitem').element().textContent)
		.toContain('consumer_d');
	await vi.waitFor(() =>
		expect(api.getObjectValue).toHaveBeenCalledWith(
			'release_token',
			variantD.id,
		),
	);
	await expect
		.element(dialog.getByRole('textbox', { name: 'Ciphertext (base64)' }))
		.toHaveValue('c2VhbGVk');
});

test('Edit says which variant it is editing', async () => {
	const screen = await render(Overview, { data: variantData });

	await variantCard(screen, 'consumer_d')
		.getByRole('button', { name: 'Edit' })
		.click();

	const dialog = screen.getByRole('dialog', { name: 'Edit release_token' });
	await expect
		.poll(() => dialog.element().textContent)
		.toContain('Variant for consumer_d');
	await expect
		.poll(() => dialog.element().textContent)
		.not.toContain('consumer_a');
});

test('Delete confirms the variant and removes that id, not its sibling', async () => {
	api.deleteObject.mockResolvedValue(undefined);
	const screen = await render(Overview, { data: variantData });

	await fromMenu(screen, variantCard(screen, 'consumer_d'), 'Delete…');

	const dialog = screen.getByRole('alertdialog', {
		name: 'Delete release_token?',
	});
	await expect
		.poll(() => dialog.element().textContent)
		.toContain('consumer_d uses this variant');
	await dialog.getByRole('button', { name: 'Delete variant' }).click();
	await vi.waitFor(() =>
		expect(api.deleteObject).toHaveBeenCalledWith('release_token', variantD.id),
	);
	expect(api.deleteObject).toHaveBeenCalledTimes(1);
});

test("the name links to the variant's own page by id", async () => {
	const screen = await render(Overview, { data: variantData });

	await expect
		.element(
			variantCard(screen, 'consumer_d').getByRole('link', {
				name: 'release_token',
			}),
		)
		.toHaveAttribute('href', `/secrets/release_token?id=${variantD.id}`);
});

// alrayyes/hush-hush#1244: Copy and Edit stay on the row, the rest is in a menu.
test('a row offers Copy, Edit and a More menu, and no View, Inspect or Delete button', async () => {
	const screen = await render(Overview, { data: variantData });
	const card = variantCard(screen, 'consumer_d');

	await expect
		.element(card.getByRole('button', { name: 'Edit' }))
		.toBeVisible();
	for (const name of ['View', 'Delete', 'Inspect']) {
		expect(card.getByRole('button', { name, exact: true }).query()).toBeNull();
	}
	expect(card.getByRole('link', { name: 'Inspect' }).query()).toBeNull();
	expect(card.element().textContent).not.toContain('age-encrypted');

	await card.getByRole('button', { name: /^More actions for / }).click();

	await expect
		.element(screen.getByRole('menuitem', { name: 'Open details' }))
		.toHaveAttribute('href', `/secrets/release_token?id=${variantD.id}`);
});

test('a name with one variant carries no variant label', async () => {
	const screen = await render(Overview, {
		data: { ...data, objects: [variantA] },
	});

	await cards(screen).getByRole('button', { name: 'Edit' }).click();

	const dialog = screen.getByRole('dialog', { name: 'Edit release_token' });
	await expect.element(dialog).toBeVisible();
	await expect
		.poll(() => dialog.element().textContent)
		.not.toContain('Variant for');
});

// alrayyes/hush-hush#480: below md the list is one card per secret, with a
// search box that filters by id or description.
const described = {
	...data,
	objects: [
		{
			...secret('mattermost_deploy_webhook', []),
			description: 'prod deploy webhook for homelab/vps-docker',
		},
		{ ...secret('other_secret', []), description: 'something else' },
	],
};
const searchBox = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('searchbox', { name: 'Filter secrets' });

test('a card shows the secret and its description', async () => {
	const screen = await render(Overview, { data: described });

	const card = cards(screen).filter({ hasText: 'mattermost_deploy_webhook' });
	await expect
		.poll(() => card.element().textContent)
		.toContain('prod deploy webhook for homelab/vps-docker');
});

test('searching matches the id or the description', async () => {
	const screen = await render(Overview, { data: described });

	await searchBox(screen).fill('vps-docker');
	await expect.poll(() => cards(screen).elements().length).toBe(1);
	await expect
		.poll(() => cards(screen).element().textContent)
		.toContain('mattermost_deploy_webhook');

	await searchBox(screen).fill('other_');
	await expect.poll(() => cards(screen).elements().length).toBe(1);
	await expect
		.poll(() => cards(screen).element().textContent)
		.toContain('other_secret');
});

test('a search that matches nothing says so, and clearing it brings the list back', async () => {
	const screen = await render(Overview, { data: described });

	await searchBox(screen).fill('no-such-secret');

	await expect.poll(() => cards(screen).elements().length).toBe(0);
	await expect
		.poll(() => document.body.textContent)
		.toContain('No secrets match “no-such-secret”.');
	await searchBox(screen).fill('');
	await expect.poll(() => cards(screen).elements().length).toBe(2);
});

test('Delete asks first, and Cancel deletes nothing', async () => {
	const screen = await render(Overview, { data: described });

	await fromMenu(
		screen,
		cards(screen).filter({ hasText: 'mattermost_deploy_webhook' }),
		'Delete…',
	);

	const dialog = screen.getByRole('alertdialog', {
		name: 'Delete mattermost_deploy_webhook?',
	});
	await expect.element(dialog).toBeVisible();
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(api.deleteObject).not.toHaveBeenCalled();
});

// alrayyes/hush-hush#523, #804, #386: the create dialog seals one plaintext in
// the browser. The owner's own key is the recipient here (the readable-copy
// checkbox), so no consumer needs picking; what reaches the API is read back
// by decrypting it with that key.
const ownerIdentity = await age.generateIdentity();
const ownerPublicKey = await age.identityToRecipient(ownerIdentity);
const openCreate = async (screen: Awaited<ReturnType<typeof render>>) => {
	await screen.getByRole('button', { name: 'New secret' }).click();
	const dialog = screen.getByRole('dialog', { name: 'Create a secret' });
	await dialog
		.getByLabelText('Name', { exact: true })
		.fill('mattermost_deploy_webhook');
	await dialog.getByLabelText('Keep a readable copy for yourself').click();

	return dialog;
};
const unseal = async (value: string) => {
	const decrypter = new age.Decrypter();
	decrypter.addIdentity(ownerIdentity);

	return decrypter.decrypt(
		Uint8Array.from(atob(value), (c) => c.charCodeAt(0)),
		'text',
	);
};

test('a value with stray whitespace is trimmed before it is sealed, and tags are normalised', async () => {
	api.createObject.mockResolvedValue(undefined);
	const screen = await render(Overview, {
		data: { ...data, ownerPublicKey },
	});
	const dialog = await openCreate(screen);
	const plaintext = 'prod deploy webhook secret,\nsealed client-side';
	await dialog
		.getByLabelText('Value', { exact: true })
		.fill(`  \n${plaintext}\t \n`);
	await dialog.getByLabelText('Tags').fill('Prod, homelab, prod');

	await dialog.getByRole('button', { name: 'Create' }).click();

	await vi.waitFor(() => expect(api.createObject).toHaveBeenCalled());
	const sent = api.createObject.mock.calls[0]?.[0];
	expect(sent.slug).toBe('mattermost_deploy_webhook');
	expect(sent.tags).toEqual(['prod', 'homelab']);
	expect(sent.keep_readable_copy).toBe(true);
	expect(await unseal(sent.value)).toBe(plaintext);
});

test('a tag the API would refuse stops the submit and is named', async () => {
	const screen = await render(Overview, {
		data: { ...data, ownerPublicKey },
	});
	const dialog = await openCreate(screen);
	await dialog.getByLabelText('Value', { exact: true }).fill('a value');
	await dialog.getByLabelText('Tags').fill('prod, bad tag');

	await dialog.getByRole('button', { name: 'Create' }).click();

	await expect
		.poll(() => dialog.element().textContent)
		.toContain('"bad tag" is not a valid tag.');
	expect(api.createObject).not.toHaveBeenCalled();
	await expect.element(dialog).toBeVisible();
});

test('a value that is only whitespace counts as empty', async () => {
	const screen = await render(Overview, {
		data: { ...data, ownerPublicKey },
	});
	const dialog = await openCreate(screen);
	await dialog.getByLabelText('Value', { exact: true }).fill(' \n\t ');

	await dialog.getByRole('button', { name: 'Create' }).click();

	await expect
		.poll(() => dialog.getByRole('alert').element().textContent)
		.toBe('Enter a value.');
	expect(api.createObject).not.toHaveBeenCalled();
});

// A secret with a hundred consumers shows two, and a button opens them all.
const hundred = Array.from(
	{ length: 100 },
	(_, i) => `consumer_${String(i).padStart(3, '0')}`,
);
test('a card with many consumers offers them all in a dialog that counts them', async () => {
	const screen = await render(Overview, {
		data: {
			...data,
			objects: [{ ...secret('many_consumers', []), used_by: hundred }],
		},
	});

	await cards(screen)
		.getByRole('button', {
			name: '+98 more: show all 100 consumers of many_consumers',
		})
		.click();

	const dialog = screen.getByRole('dialog', {
		name: 'Consumers of many_consumers',
	});
	await expect
		.poll(() => dialog.element().textContent)
		.toContain('100 consumers');
	await expect
		.poll(() => dialog.getByRole('status').element().textContent?.trim())
		.toBe('100 of 100 shown');
});

// alrayyes/hush-hush#784, #843: an edit that types no value and keeps the
// consumers is a PATCH of just what changed, with no re-seal and no PUT.
const editable = {
	...secret('mattermost_deploy_webhook', ['homelab', 'prod']),
	used_by: ['homelab'],
	description: 'prod deploy webhook',
};
const editData = {
	...data,
	ownerPublicKey,
	objects: [editable],
};
const openEdit = async (screen: Awaited<ReturnType<typeof render>>) => {
	api.listConsumerDirectory.mockResolvedValue([
		{ name: 'homelab', secret_count: 1, public_key: ownerPublicKey },
		{ name: 'ci', secret_count: 0 },
	]);
	await cards(screen).getByRole('button', { name: 'Edit' }).click();

	return screen.getByRole('dialog', {
		name: 'Edit mattermost_deploy_webhook',
	});
};

test('Edit opens with the secret’s id, description, tags and consumers', async () => {
	const screen = await render(Overview, { data: editData });
	const dialog = await openEdit(screen);

	await expect
		.element(dialog.getByLabelText('Name', { exact: true }))
		.toHaveValue('mattermost_deploy_webhook');
	await expect
		.element(dialog.getByLabelText('Description'))
		.toHaveValue('prod deploy webhook');
	await expect
		.element(dialog.getByLabelText('Tags'))
		.toHaveValue('homelab, prod');
	await expect
		.element(dialog.getByRole('button', { name: 'Remove homelab' }))
		.toBeVisible();
});

test('changing only the description PATCHes just the description, with no re-seal', async () => {
	api.patchObject.mockResolvedValue(undefined);
	const screen = await render(Overview, { data: editData });
	const dialog = await openEdit(screen);
	await dialog.getByLabelText('Description').fill('rotated by the on-call');

	await dialog.getByRole('button', { name: 'Save' }).click();

	await vi.waitFor(() =>
		expect(api.patchObject).toHaveBeenCalledWith(
			'mattermost_deploy_webhook',
			editable.id,
			{ description: 'rotated by the on-call' },
		),
	);
	expect(api.updateObject).not.toHaveBeenCalled();
});

test('changing only the tags PATCHes just the tags, and emptying them clears them', async () => {
	api.patchObject.mockResolvedValue(undefined);
	const screen = await render(Overview, { data: editData });
	const dialog = await openEdit(screen);
	await dialog.getByLabelText('Tags').fill('ops, rotated');
	await dialog.getByRole('button', { name: 'Save' }).click();
	await vi.waitFor(() =>
		expect(api.patchObject).toHaveBeenLastCalledWith(
			'mattermost_deploy_webhook',
			editable.id,
			{ tags: ['ops', 'rotated'] },
		),
	);

	const again = await openEdit(screen);
	await again.getByLabelText('Tags').fill('');
	await again.getByRole('button', { name: 'Save' }).click();

	await vi.waitFor(() =>
		expect(api.patchObject).toHaveBeenLastCalledWith(
			'mattermost_deploy_webhook',
			editable.id,
			{ tags: [] },
		),
	);
	expect(api.updateObject).not.toHaveBeenCalled();
});

test('a rename the server refuses shows its message and keeps the dialog', async () => {
	api.patchObject.mockRejectedValue(new ApiError(400, 'slug is not valid'));
	const screen = await render(Overview, { data: editData });
	const dialog = await openEdit(screen);
	await dialog.getByLabelText('Name', { exact: true }).fill('Not A Slug');

	await dialog.getByRole('button', { name: 'Save' }).click();

	await expect
		.poll(() => dialog.getByRole('alert').element().textContent)
		.toContain('slug is not valid');
	await expect.element(dialog).toBeVisible();
});

test('a typed value is sealed and PUT with the consumers, then the tags PATCH if they changed', async () => {
	api.updateObject.mockResolvedValue(undefined);
	api.patchObject.mockResolvedValue(undefined);
	const screen = await render(Overview, { data: editData });
	const dialog = await openEdit(screen);
	await dialog.getByText('Replace the value', { exact: false }).click();
	await dialog.getByLabelText('New value (optional)').fill('rotated');
	await dialog.getByLabelText('Tags').fill('prod');

	await dialog.getByRole('button', { name: 'Save' }).click();

	await vi.waitFor(() => expect(api.updateObject).toHaveBeenCalled());
	const [slug, sealed, usedBy, , , id] = api.updateObject.mock.calls[0] ?? [];
	expect(slug).toBe('mattermost_deploy_webhook');
	expect(usedBy).toEqual(['homelab']);
	expect(id).toBe(editable.id);
	expect(await unseal(sealed)).toBe('rotated');
	await vi.waitFor(() =>
		expect(api.patchObject).toHaveBeenCalledWith(
			'mattermost_deploy_webhook',
			editable.id,
			{ tags: ['prod'] },
		),
	);
});

test('a consumer with no registered key is marked, and one with a key is not', async () => {
	const screen = await render(Overview, { data: editData });
	const dialog = await openEdit(screen);
	await dialog.getByRole('combobox').fill('ci');
	await screen.getByRole('option', { name: 'ci', exact: true }).click();

	await expect.poll(() => dialog.element().textContent).toContain('(no key)');
	expect(dialog.element().textContent?.match(/\(no key\)/g)).toHaveLength(1);
});

// alrayyes/hush-hush#1131: every data column of the Secrets table sorts.
const sortData = {
	...data,
	objects: [
		{
			...secret('bravo', ['zulu']),
			description: 'second',
			created_at: '2026-03-01T00:00:00Z',
			updated_at: '2026-03-02T00:00:00Z',
		},
		{
			...secret('alpha', ['mike']),
			description: 'third',
			created_at: '2026-01-01T00:00:00Z',
			updated_at: '2026-05-02T00:00:00Z',
		},
		{
			...secret('charlie', []),
			description: 'first',
			created_at: '2026-02-01T00:00:00Z',
			updated_at: '2026-04-02T00:00:00Z',
		},
	],
};
const rowIds = (screen: { container: Element }) =>
	[...screen.container.querySelectorAll('tbody tr td:first-child a[title]')]
		.map((cell) => cell.getAttribute('title'))
		.filter((title) => title !== null);

test.each([
	['', ['bravo', 'alpha', 'charlie']],
	['?sort=id', ['alpha', 'bravo', 'charlie']],
	['?sort=description', ['charlie', 'bravo', 'alpha']],
	['?sort=tags', ['alpha', 'bravo', 'charlie']],
	['?sort=tags&order=desc', ['bravo', 'alpha', 'charlie']],
	['?sort=updated&order=desc', ['alpha', 'charlie', 'bravo']],
])('at %j the rows read %j', async (search, expected) => {
	router.url = new URL(`http://localhost/${search}`);

	const screen = await render(Overview, { data: sortData });

	await expect.poll(() => rowIds(screen)).toEqual(expected);
});

test('every Secrets column but Actions has a sort button', async () => {
	const screen = await render(Overview, { data: sortData });
	const header = (name: string) =>
		screen.getByRole('columnheader', { name, exact: true });

	expect(header('Created').query()).toBeNull();
	for (const name of ['Id', 'Description', 'Tags', 'Updated']) {
		await expect
			.element(header(name).getByRole('button', { name }))
			.toBeVisible();
	}
	expect(header('Actions').getByRole('button').query()).toBeNull();
});

test('a Secrets header asks for its order from page 1, keeping the filters', async () => {
	router.url = new URL('http://localhost/?page=2&size=50&sort=updated');
	const screen = await render(Overview, {
		data: { ...data, filters: { usedBy: ['a'] } },
	});
	const updated = screen.getByRole('columnheader', {
		name: 'Updated',
		exact: true,
	});

	await expect.element(updated).toHaveAttribute('aria-sort', 'ascending');
	await updated.getByRole('button').click();

	expect(router.goto).toHaveBeenCalledWith(
		'/?used_by=a&size=50&sort=updated&order=desc',
		{ replace: true, reset: false },
	);
});

test('the pager links keep the order', async () => {
	router.url = new URL('http://localhost/?sort=id&order=desc');
	const screen = await render(Overview, { data });

	await expect
		.element(screen.getByRole('link', { name: 'Page 2' }))
		.toHaveAttribute('href', '/?page=2&sort=id&order=desc');
});

test('picking a page size keeps the order', async () => {
	router.url = new URL('http://localhost/?sort=id&order=desc');
	const screen = await render(Overview, { data });

	await sizeSelect(screen).click();
	await screen.getByRole('option', { name: '50', exact: true }).click();

	await vi.waitFor(() =>
		expect(router.goto).toHaveBeenCalledWith('/?size=50&sort=id&order=desc', {
			reset: false,
		}),
	);
});

test('Clear filters keeps the order', async () => {
	router.url = new URL('http://localhost/?used_by=ci&sort=id&order=desc');
	const screen = await render(Overview, {
		data: { ...data, filters: { usedBy: ['ci'] } },
	});

	await screen.getByRole('button', { name: 'Clear filters' }).first().click();

	expect(router.goto).toHaveBeenCalledWith('/?sort=id&order=desc', {
		replace: true,
		reset: false,
	});
});

// Applying filters reads the list again, and the page keeps the old address
// until that lands.
test('a sort press while another is still loading counts from that one', async () => {
	router.navigating.to = {
		url: new URL('http://localhost/?used_by=ci&sort=id&size=50'),
	};
	const screen = await render(Overview, { data });

	await screen
		.getByRole('columnheader', { name: 'Id', exact: true })
		.getByRole('button')
		.click();

	expect(router.goto).toHaveBeenCalledWith(
		'/?used_by=ci&size=50&sort=id&order=desc',
		{ replace: true, reset: false },
	);
});

// alrayyes/hush-hush#1245: one Filters button, beside the search, opens the
// filters and says how many are on.
const filtersButton = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('button', { name: /^Filters/ });

test('the Filters button opens the filters and counts a picked tag', async () => {
	const screen = await render(Overview, { data: tagData });
	const button = filtersButton(screen);

	await expect.element(button).toHaveAttribute('aria-expanded', 'false');
	await expect.element(button).toHaveAccessibleName('Filters');
	await button.click();
	await expect.element(button).toHaveAttribute('aria-expanded', 'true');
	await expect.element(screen.getByLabelText('Updated since')).toBeVisible();

	await pill(screen, 'prod (2)').click();
	await expect.element(button).toHaveAccessibleName('Filters 1 active');
});

test('filters from the address count on the button and start open', async () => {
	const screen = await render(Overview, {
		data: {
			...tagData,
			filters: {
				usedBy: [],
				createdBy: 'admin',
				updatedSince: '2026-01-01',
			},
		},
	});

	await expect
		.element(filtersButton(screen))
		.toHaveAccessibleName('Filters 2 active');
	await expect
		.element(filtersButton(screen))
		.toHaveAttribute('aria-expanded', 'true');
});

// alrayyes/hush-hush#1236: a failed fetch in the View dialog can be run again.
test('the View dialog offers Try again after a failed fetch', async () => {
	api.getObjectValue
		.mockRejectedValueOnce(new TypeError('Failed to fetch'))
		.mockResolvedValueOnce('c2VhbGVk');
	const screen = await render(Overview, { data });

	await fromMenu(screen, cards(screen).first(), 'View sealed value');
	await expect
		.element(screen.getByText('Couldn’t load the sealed value.'))
		.toBeVisible();
	await screen.getByRole('button', { name: 'Try again' }).click();

	await expect
		.element(screen.getByRole('textbox', { name: 'Ciphertext (base64)' }))
		.toHaveValue('c2VhbGVk');
	expect(screen.getByRole('alert').query()).toBeNull();
});

// #1246: the count shows above the list, with each filter as a chip.
const status = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('status').filter({ hasText: 'secret' });

test('the count shows above a list that fits one page', async () => {
	const screen = await render(Overview, {
		data: { ...data, objects: objects.slice(0, 3), total: 3 },
	});

	await expect.element(status(screen)).toHaveTextContent('3 secrets');
	expect(screen.getByRole('button', { name: 'Clear all' }).query()).toBeNull();
});

test('each filter is a chip beside the count, and Clear all resets every one', async () => {
	router.url = new URL('http://localhost/?created_since=2025-01-01');
	const screen = await render(Overview, {
		data: {
			...data,
			total: 77,
			filters: { usedBy: ['acme/web'], createdSince: '2025-01-01' },
		},
	});
	const search = screen.getByRole('searchbox', { name: 'Filter secrets' });
	await search.fill('paging_0');

	await expect.element(status(screen)).toHaveTextContent('10 of 77 secrets');
	for (const name of [
		'Remove used by filter acme/web',
		'Remove created since filter',
		'Remove text filter',
	]) {
		await expect.element(screen.getByRole('button', { name })).toBeVisible();
	}

	await screen.getByRole('button', { name: 'Clear all' }).click();

	await expect.element(search).toHaveValue('');
	expect(router.goto).toHaveBeenLastCalledWith('/', {
		replace: true,
		reset: false,
	});
});

test('removing a chip takes only that filter off', async () => {
	const screen = await render(Overview, {
		data: {
			...data,
			total: 21,
			filters: { usedBy: ['a', 'b'], createdSince: '2025-01-01' },
		},
	});

	await screen.getByRole('button', { name: 'Remove used by filter a' }).click();

	expect(router.goto).toHaveBeenLastCalledWith(
		'/?used_by=b&created_since=2025-01-01',
		{ replace: true, reset: false },
	);
});

test('the search field has its own clear button', async () => {
	const screen = await render(Overview, { data: { ...data, total: 21 } });
	const search = screen.getByRole('searchbox', { name: 'Filter secrets' });
	await search.fill('paging_0');

	await screen.getByRole('button', { name: 'Clear filter' }).click();

	await expect.element(search).toHaveValue('');
	await expect.element(search).toHaveFocus();
});

// Clearing everything is one navigation: the emptied search box mustn't send a
// second one carrying the filters being cleared.
test('Clear all from page 2 drops the URL filters too', async () => {
	router.url = new URL('http://localhost/?page=2&used_by=acme%2Fweb');
	const screen = await render(Overview, {
		data: { ...data, total: 77, filters: { usedBy: ['acme/web'] } },
	});
	await screen
		.getByRole('searchbox', { name: 'Filter secrets' })
		.fill('paging');
	router.goto.mockReset();

	await screen.getByRole('button', { name: 'Clear all' }).click();

	await expect
		.element(screen.getByRole('searchbox', { name: 'Filter secrets' }))
		.toHaveValue('');
	expect(router.goto.mock.calls.map(([href]) => href)).toEqual(['/']);
});

// A second chip removed before the first reload lands must not bring the first
// one back.
test('removing a chip builds on a navigation still under way', async () => {
	router.url = new URL(
		'http://localhost/?used_by=acme%2Fweb&created_since=2025-01-01',
	);
	router.navigating.to = {
		url: new URL('http://localhost/?created_since=2025-01-01'),
	};
	const screen = await render(Overview, {
		data: {
			...data,
			filters: { usedBy: ['acme/web'], createdSince: '2025-01-01' },
		},
	});

	await screen
		.getByRole('button', { name: 'Remove created since filter' })
		.click();

	expect(router.goto.mock.calls.at(-1)?.[0]).toBe('/');
});

test('two used-by chips removed before the reload lands both stay gone', async () => {
	router.url = new URL('http://localhost/?used_by=a%2Fone&used_by=b%2Ftwo');
	router.navigating.to = {
		url: new URL('http://localhost/?used_by=b%2Ftwo'),
	};
	const screen = await render(Overview, {
		data: { ...data, filters: { usedBy: ['a/one', 'b/two'] } },
	});

	await screen
		.getByRole('button', { name: 'Remove used by filter b/two' })
		.click();

	expect(router.goto.mock.calls.at(-1)?.[0]).toBe('/');
});

// The consumer filter leaves one variant in the list, which still isn't the
// whole secret (alrayyes/hush-hush#1250).
test('Delete on a filtered list still says it removes one variant', async () => {
	const screen = await render(Overview, {
		data: {
			...data,
			objects: [variantD],
			everything: [variantA, variantD],
		},
	});

	await fromMenu(screen, variantCard(screen, 'consumer_d'), 'Delete…');

	await expect
		.element(screen.getByRole('button', { name: 'Delete variant' }))
		.toBeVisible();
});

// alrayyes/hush-hush#1256
const consumerView = {
	...data,
	filters: { usedBy: ['acme/web'], from: '/consumers?q=acme&sort=tokens' },
};

test('the consumer view names the consumer, links back and closes Filters', async () => {
	const screen = await render(Overview, { data: consumerView });

	await expect
		.element(screen.getByRole('heading', { level: 1 }))
		.toHaveTextContent('Secrets for acme/web');
	await expect
		.element(screen.getByRole('link', { name: '← Consumers' }))
		.toHaveAttribute('href', '/consumers?q=acme&sort=tokens');
	await expect
		.element(screen.getByRole('button', { name: /^Filters/ }))
		.toHaveAttribute('aria-expanded', 'false');
});

test('a plain used_by address is still the Secrets page', async () => {
	const screen = await render(Overview, {
		data: { ...data, filters: { usedBy: ['acme/web'] } },
	});

	await expect
		.element(screen.getByRole('heading', { level: 1 }))
		.toHaveTextContent('Secrets');
	expect(screen.container.textContent).not.toContain('Secrets for');
	await expect
		.element(screen.getByRole('button', { name: /^Filters/ }))
		.toHaveAttribute('aria-expanded', 'true');
});

test('changing a filter keeps the consumer view while its consumer is the one filtered', async () => {
	const screen = await render(Overview, { data: consumerView });
	await screen.getByRole('button', { name: /^Filters/ }).click();

	await screen.getByLabelText('Updated since').fill('2025-01-02');

	await vi.waitFor(() =>
		expect(router.goto.mock.calls.at(-1)?.[0]).toBe(
			'/?used_by=acme%2Fweb&updated_since=2025-01-02&from=%2Fconsumers%3Fq%3Dacme%26sort%3Dtokens',
		),
	);
});

test('the consumer view titles the tab after the consumer', async () => {
	await render(Overview, { data: consumerView });

	await expect
		.poll(() => document.title)
		.toBe('Secrets for acme/web - hush-hush');
});
