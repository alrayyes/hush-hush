import { beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import BackLink from './BackLink.svelte';

// The link learns where the owner came from through afterNavigate and who
// they are through the page data; both are stood in for here.
const stub = vi.hoisted(() => ({
	afterNavigate: vi.fn(),
	authenticated: true,
}));

vi.mock('$app/navigation', () => ({ afterNavigate: stub.afterNavigate }));
vi.mock('$app/state', () => ({
	page: {
		get data() {
			return { authenticated: stub.authenticated };
		},
	},
}));

function arrive(fromPath: string | null) {
	const onNavigate = stub.afterNavigate.mock.calls.at(-1)?.[0];
	onNavigate({
		from: fromPath ? { url: new URL(`http://localhost${fromPath}`) } : null,
	});
}

beforeEach(() => {
	stub.afterNavigate.mockReset();
	stub.authenticated = true;
});

test('opened directly while signed in, it points at Secrets', async () => {
	const screen = await render(BackLink);

	arrive(null);

	const link = screen.getByRole('link', { name: '← Secrets' });
	await expect.element(link).toHaveAttribute('href', '/');
});

test('opened directly while signed out, it points at Sign in', async () => {
	stub.authenticated = false;
	const screen = await render(BackLink);

	arrive(null);

	const link = screen.getByRole('link', { name: '← Sign in' });
	await expect.element(link).toHaveAttribute('href', '/login');
});

test('after coming from Settings it names Settings', async () => {
	const screen = await render(BackLink);

	arrive('/settings');

	await expect
		.element(screen.getByRole('link', { name: '← Settings' }))
		.toBeVisible();
});

test('following it goes back in history instead of loading a fresh page', async () => {
	const back = vi.spyOn(history, 'back').mockImplementation(() => {});
	const screen = await render(BackLink);
	arrive('/settings');

	await screen.getByRole('link', { name: '← Settings' }).click();

	expect(back).toHaveBeenCalledOnce();
});
