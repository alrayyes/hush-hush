import { beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { ApiError, NetworkError } from '#lib/api.js';
import { goto } from '$app/navigation';
import Page from './+page.svelte';

// The page asks the server whether an account exists, then runs the passkey
// ceremony. Both are stood in for, so each test picks the state and the
// failure it needs.
const stub = vi.hoisted(() => ({
	getAuthStatus: vi.fn(),
	login: vi.fn(),
	registerPasskey: vi.fn(),
}));

const route = vi.hoisted(() => ({ data: { authenticated: false } }));

vi.mock('$app/state', () => ({ page: route }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidate: vi.fn() }));
vi.mock('#lib/api.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api.js')>()),
	getAuthStatus: stub.getAuthStatus,
}));
vi.mock('#lib/auth.js', () => ({
	login: stub.login,
	registerPasskey: stub.registerPasskey,
}));

beforeEach(() => {
	for (const fn of Object.values(stub)) fn.mockReset();
	vi.mocked(goto).mockReset();
	route.data.authenticated = false;
	sessionStorage.clear();
});

test('a signed-out visitor sees a Sign in card with one passkey button', async () => {
	stub.getAuthStatus.mockResolvedValue(true);
	const screen = await render(Page);

	await expect
		.element(screen.getByRole('heading', { level: 1, name: 'Sign in' }))
		.toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Sign in with a passkey' }))
		.toBeVisible();
});

test("Can't sign in? links to starting over without a passkey", async () => {
	stub.getAuthStatus.mockResolvedValue(true);
	const screen = await render(Page);

	await screen.getByText("Can't sign in?").click();

	await expect
		.element(
			screen.getByRole('link', { name: 'Starting over without a passkey' }),
		)
		.toHaveAttribute('href', expect.stringContaining('#starting-over'));
});

test("Can't sign in? offers the recovery phrase", async () => {
	stub.getAuthStatus.mockResolvedValue(true);
	const screen = await render(Page);

	await screen.getByText("Can't sign in?").click();

	await expect
		.element(screen.getByRole('link', { name: 'Use your recovery phrase' }))
		.toHaveAttribute('href', '/login/recover');
});

test('a server with no account offers to set up and create a passkey', async () => {
	stub.getAuthStatus.mockResolvedValue(false);
	const screen = await render(Page);

	await expect
		.element(
			screen.getByRole('heading', { level: 1, name: 'Set up hush-hush' }),
		)
		.toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Create a passkey' }))
		.toBeVisible();
});

const failures: [string, unknown, string][] = [
	[
		'a closed prompt',
		new DOMException('x', 'NotAllowedError'),
		'prompt was closed',
	],
	['a refused passkey', new ApiError(401, 'no'), "didn't accept that passkey"],
	['an unreachable server', new NetworkError('offline'), 'reach the server'],
];

for (const [name, err, message] of failures) {
	test(`${name} gets its own message in an alert`, async () => {
		stub.getAuthStatus.mockResolvedValue(true);
		stub.login.mockRejectedValue(err);
		const screen = await render(Page);

		await screen
			.getByRole('button', { name: 'Sign in with a passkey' })
			.click();

		const alert = screen.getByRole('alert');
		await expect.poll(() => alert.element().textContent).toContain(message);
		await expect
			.poll(() => alert.element().textContent)
			.not.toContain('Login failed');
	});
}

test('a visitor sent here from Settings is told, and lands back there', async () => {
	stub.getAuthStatus.mockResolvedValue(true);
	stub.login.mockResolvedValue(undefined);
	sessionStorage.setItem('hush-hush:return-to', '/settings');
	const screen = await render(Page);

	await expect
		.element(screen.getByText('Sign in to continue to Settings.'))
		.toBeVisible();
	await screen.getByRole('button', { name: 'Sign in with a passkey' }).click();

	await expect.poll(() => vi.mocked(goto).mock.calls[0]?.[0]).toBe('/settings');
	expect(sessionStorage.getItem('hush-hush:return-to')).toBeNull();
});

test('a sign-in with no stored destination goes to the home page', async () => {
	stub.getAuthStatus.mockResolvedValue(true);
	stub.login.mockResolvedValue(undefined);
	const screen = await render(Page);

	await screen.getByRole('button', { name: 'Sign in with a passkey' }).click();

	await expect.poll(() => vi.mocked(goto).mock.calls[0]?.[0]).toBe('/');
});

test('a signed-in visitor opening the page goes on, with no sign-in button', async () => {
	route.data.authenticated = true;
	stub.getAuthStatus.mockResolvedValue(true);
	const screen = await render(Page);

	await expect.poll(() => vi.mocked(goto).mock.calls[0]?.[0]).toBe('/');
	expect(
		screen.getByRole('button', { name: 'Sign in with a passkey' }).elements(),
	).toHaveLength(0);
});

test('a first registration lands on the remembered page once the phrase is saved', async () => {
	stub.getAuthStatus.mockResolvedValue(false);
	stub.registerPasskey.mockResolvedValue({ recoveryPhrase: 'one two three' });
	sessionStorage.setItem('hush-hush:return-to', '/consumers');
	const screen = await render(Page);

	await screen.getByRole('button', { name: 'Create a passkey' }).click();
	await screen.getByRole('checkbox').click();
	await screen.getByRole('button', { name: "I've saved it" }).click();

	await expect
		.poll(() => vi.mocked(goto).mock.calls[0]?.[0])
		.toBe('/consumers');
});

test('the first phrase cannot be dismissed before it is marked as saved', async () => {
	stub.getAuthStatus.mockResolvedValue(false);
	stub.registerPasskey.mockResolvedValue({ recoveryPhrase: 'one two three' });
	const screen = await render(Page);

	await screen.getByRole('button', { name: 'Create a passkey' }).click();
	await expect
		.element(screen.getByRole('button', { name: "I've saved it" }))
		.toBeDisabled();
	await userEvent.keyboard('{Escape}');

	await expect
		.element(screen.getByText('Save your recovery phrase'))
		.toBeVisible();
	expect(vi.mocked(goto)).not.toHaveBeenCalled();
	expect(screen.getByRole('button', { name: 'Close' }).query()).toBeNull();
});

test('a registration with no phrase to show goes to the remembered page', async () => {
	stub.getAuthStatus.mockResolvedValue(false);
	stub.registerPasskey.mockResolvedValue({});
	sessionStorage.setItem('hush-hush:return-to', '/audit-log');
	const screen = await render(Page);

	await screen.getByRole('button', { name: 'Create a passkey' }).click();

	await expect
		.poll(() => vi.mocked(goto).mock.calls[0]?.[0])
		.toBe('/audit-log');
});
