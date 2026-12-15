import { createRawSnippet } from 'svelte';
import { beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Layout from './+layout.svelte';

// The chrome reads the address through $app/state and logs out through
// #lib/api.js and $app/navigation. All are stood in for, so a test sets the
// path it loads at and sees what Sign out calls.
const stub = vi.hoisted(() => ({
	url: new URL('http://localhost/'),
	logout: vi.fn(),
	invalidate: vi.fn(),
	goto: vi.fn(),
	getPreferences: vi.fn(),
	putTheme: vi.fn(),
}));

vi.mock('$app/state', () => ({
	navigating: { to: null },
	page: {
		get url() {
			return stub.url;
		},
	},
}));
vi.mock('$app/navigation', () => ({
	goto: stub.goto,
	invalidate: stub.invalidate,
}));
vi.mock('#lib/api.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api.js')>()),
	logout: stub.logout,
	getPreferences: stub.getPreferences,
	putTheme: stub.putTheme,
}));

const children = createRawSnippet(() => ({
	render: () => '<main>page</main>',
}));
const data = {
	version: 'v1.2.3',
	healthy: true,
	environment: 'e2e / local',
	authenticated: true,
};

beforeEach(() => {
	for (const fn of [
		stub.logout,
		stub.invalidate,
		stub.goto,
		stub.getPreferences,
		stub.putTheme,
	])
		fn.mockReset();
	stub.getPreferences.mockResolvedValue({ theme: null });
	stub.putTheme.mockResolvedValue({ theme: 'dark' });
	localStorage.removeItem('theme');
	document.documentElement.setAttribute('data-theme', 'light');
	stub.url = new URL('http://localhost/');
});

// Both navs are in the DOM at every width and CSS picks one, so they are
// found by their landmark label rather than by what is displayed.
const navLinks = (label: string) => [
	...document.querySelectorAll<HTMLAnchorElement>(
		`nav[aria-label="${label}"] a`,
	),
];
const current = (links: HTMLAnchorElement[]) =>
	links
		.filter((link) => link.getAttribute('aria-current') === 'page')
		.map((link) => link.textContent?.trim());

// alrayyes/hush-hush#481: the top bar names the app and the instance, and
// says whether /healthz answered.
test('the top bar carries the brand, the instance label and an Online pill', async () => {
	const screen = await render(Layout, { data, children });

	const bar = screen.getByRole('banner');
	await expect.poll(() => bar.element().textContent).toContain('HUSH-HUSH');
	expect(bar.element().textContent).toContain('e2e / local');
	expect(bar.element().textContent).toContain('Online');
	expect(bar.element().textContent).not.toContain('Offline');
	const brand = [...bar.element().querySelectorAll('span')].find(
		(span) => span.textContent === 'HUSH-HUSH',
	);
	expect(brand?.parentElement?.children).toHaveLength(3);
});

// #1336: the app's own mark sits before the name, decorative.
test('the top bar shows the logo right before the name, as a decorative image', async () => {
	const screen = await render(Layout, { data, children });

	const bar = screen.getByRole('banner');
	await expect.poll(() => bar.element().textContent).toContain('HUSH-HUSH');
	const brand = [...bar.element().querySelectorAll('span')].find(
		(span) => span.textContent === 'HUSH-HUSH',
	);
	const logo = brand?.previousElementSibling;
	expect(logo?.tagName).toBe('IMG');
	expect(logo?.getAttribute('src')).toBe('/icons/icon.svg');
	expect(logo?.getAttribute('alt')).toBe('');
});

test('a failed health check reads Offline and claims neither Online nor an instance', async () => {
	const screen = await render(Layout, {
		data: { ...data, healthy: false, environment: undefined },
		children,
	});

	const bar = screen.getByRole('banner');
	await expect.poll(() => bar.element().textContent).toContain('Offline');
	expect(bar.element().textContent).not.toContain('Online');
	expect(bar.element().textContent).not.toContain('e2e / local');
	// No empty box stands where the label would be: the brand is alone.
	const brand = [...bar.element().querySelectorAll('span')].find(
		(span) => span.textContent === 'HUSH-HUSH',
	);
	expect(brand?.parentElement?.children).toHaveLength(2);
});

// #301: the current page's link carries aria-current="page", in the top nav
// and in the phone tab bar, and it moves with the address.
test.each([
	['/', 'Secrets'],
	['/consumers', 'Consumers'],
	['/audit-log', 'Audit log'],
	['/settings', 'Settings'],
])('at %s, only %s is the current page in both navs', async (path, label) => {
	stub.url = new URL(`http://localhost${path}`);
	await render(Layout, { data, children });

	for (const nav of ['Primary', 'Primary (mobile)']) {
		await expect.poll(() => navLinks(nav).length).toBe(4);
		expect(current(navLinks(nav))).toEqual([label]);
	}
});

test('a path under a section is not the section: only an exact path is current', async () => {
	stub.url = new URL('http://localhost/secrets/some_secret');
	await render(Layout, { data, children });

	await expect.poll(() => navLinks('Primary (mobile)').length).toBe(4);
	expect(current(navLinks('Primary (mobile)'))).toEqual([]);
	expect(current(navLinks('Primary'))).toEqual([]);
});

test('signed out, there is no nav, no tab bar and no account menu', async () => {
	const screen = await render(Layout, {
		data: { ...data, authenticated: false },
		children,
	});

	await expect.poll(() => screen.getByRole('banner').query()).not.toBeNull();
	expect(navLinks('Primary')).toEqual([]);
	expect(navLinks('Primary (mobile)')).toEqual([]);
	expect(
		document.querySelector('button[aria-label="Account menu"]'),
	).toBeNull();
});

// #481: below md Sign out and the theme toggle sit behind the account menu.
test('the account menu holds Sign out and the theme toggle, and Sign out leaves for /login', async () => {
	stub.logout.mockResolvedValue(undefined);
	stub.invalidate.mockResolvedValue(undefined);
	const screen = await render(Layout, { data, children });

	await screen.getByRole('button', { name: 'Account menu' }).click();

	const dialog = screen.getByRole('dialog', { name: 'Account' });
	await expect
		.element(
			dialog.getByRole('button', { name: /switch to (dark|light) mode/i }),
		)
		.toBeVisible();
	await dialog.getByRole('button', { name: 'Sign out' }).click();
	await vi.waitFor(() => expect(stub.goto).toHaveBeenCalledWith('/login'));
	expect(stub.logout).toHaveBeenCalledOnce();
	expect(stub.invalidate).toHaveBeenCalledWith('app:auth');
});

// alrayyes/hush-hush#1254: health isn't a session or a selected page, so the
// pill stays out of the accent colour, and Offline differs by shape as well.
test.each([
	[true, 'Online'],
	[false, 'Offline'],
])('healthy=%s reads %s in a neutral pill', async (healthy, word) => {
	const screen = await render(Layout, { data: { ...data, healthy }, children });

	const pill = screen.getByRole('banner').getByText(word, { exact: true });
	await expect.element(pill).toBeVisible();
	expect(pill.element().className).not.toContain('accent');
	const dot = pill.element().querySelector('[aria-hidden="true"]');
	expect(dot?.className.includes('border-2')).toBe(!healthy);
});

// alrayyes/hush-hush#1256: a consumer's secrets are part of Consumers.
test('a consumer view keeps the nav on Consumers', async () => {
	stub.url = new URL('http://localhost/?used_by=ci&from=%2Fconsumers');

	await render(Layout, { data, children });

	await expect.poll(() => current(navLinks('Primary'))).toEqual(['Consumers']);
});

// #1335: a signed-in owner's theme is kept on the server, so it follows them
// to a browser that has never seen their choice.
test('a signed-in page adopts the theme the server saved', async () => {
	stub.getPreferences.mockResolvedValue({ theme: 'dark' });

	await render(Layout, { data, children });

	await expect
		.poll(() => document.documentElement.getAttribute('data-theme'))
		.toBe('dark');
	expect(localStorage.getItem('theme')).toBe('dark');
});

test('a choice made in this browser is saved when the server has none', async () => {
	localStorage.setItem('theme', 'dark');

	await render(Layout, { data, children });

	await expect.poll(() => stub.putTheme.mock.calls).toEqual([['dark']]);
});

test('flipping the toggle while signed in saves the new theme', async () => {
	const screen = await render(Layout, { data, children });

	await screen.getByRole('button', { name: 'Account menu' }).click();
	await screen
		.getByRole('dialog', { name: 'Account' })
		.getByRole('button', { name: 'Switch to dark mode' })
		.click();

	await expect.poll(() => stub.putTheme.mock.calls).toEqual([['dark']]);
	expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
});

test('a toggle made before the saved theme arrives is not reverted by it', async () => {
	let arrive: (v: { theme: string | null }) => void = () => {};
	stub.getPreferences.mockReturnValue(
		new Promise((resolve) => {
			arrive = resolve;
		}),
	);
	const screen = await render(Layout, { data, children });

	await screen.getByRole('button', { name: 'Account menu' }).click();
	await screen
		.getByRole('dialog', { name: 'Account' })
		.getByRole('button', { name: 'Switch to dark mode' })
		.click();
	arrive({ theme: 'light' });
	await new Promise((r) => setTimeout(r, 50));

	expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
});

test('a failed save does not undo the visible change', async () => {
	stub.putTheme.mockRejectedValue(new Error('down'));
	const screen = await render(Layout, { data, children });

	await screen.getByRole('button', { name: 'Account menu' }).click();
	await screen
		.getByRole('dialog', { name: 'Account' })
		.getByRole('button', { name: 'Switch to dark mode' })
		.click();

	await expect.poll(() => stub.putTheme.mock.calls.length).toBe(1);
	expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
});

test('signed out, the page asks the server nothing and the toggle saves nothing', async () => {
	const screen = await render(Layout, {
		data: { ...data, authenticated: false },
		children,
	});

	await screen
		.getByRole('button', { name: 'Switch to dark mode' })
		.first()
		.click();

	expect(stub.getPreferences).not.toHaveBeenCalled();
	expect(stub.putTheme).not.toHaveBeenCalled();
});

test('a toggle made while signed out does not stop the saved theme applying after sign-in', async () => {
	stub.getPreferences.mockResolvedValue({ theme: 'light' });
	const screen = await render(Layout, {
		data: { ...data, authenticated: false },
		children,
	});

	await screen
		.getByRole('button', { name: 'Switch to dark mode' })
		.first()
		.click();
	expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

	await screen.rerender({ data, children });

	await expect
		.poll(() => document.documentElement.getAttribute('data-theme'))
		.toBe('light');
});
