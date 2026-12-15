import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import TokenCard from './TokenCard.svelte';

// What a token card shows and offers is what the server says (status and
// allowed_actions), never what the browser's own clock suggests
// (alrayyes/hush-hush#536). tokens.spec.ts pins the functions; this pins that
// the card uses them.
const pastExpiry = '2020-01-01T00:00:00Z';
const token = {
	description: 'deploy',
	created_at: '2019-01-01T00:00:00Z',
	expires_at: pastExpiry,
	revoked: false,
};
const handlers = {
	onextend: vi.fn(),
	onrotate: vi.fn(),
	onrevoke: vi.fn(),
	onpurge: vi.fn(),
};

test('a token the server calls active keeps Extend, Rotate and Revoke when the browser clock says it expired', async () => {
	const screen = await render(TokenCard, {
		token: {
			...token,
			status: 'active',
			allowed_actions: ['rotate', 'extend', 'revoke'],
		},
		subtitle: 'ci-runner',
		...handlers,
	});

	// alrayyes/hush-hush#1132: the badge carries a dead token's state, so a
	// live one has no status line repeating Active.
	await expect
		.element(screen.getByText('Active', { exact: true }))
		.not.toBeInTheDocument();
	await expect
		.element(screen.getByRole('button', { name: 'Extend deploy' }))
		.toBeVisible();
	// Rotate and Revoke wait in the menu (#1353).
	await expect
		.element(screen.getByRole('button', { name: 'Rotate' }))
		.not.toBeInTheDocument();
	await screen.getByRole('button', { name: 'More actions for deploy' }).click();
	await expect
		.element(screen.getByRole('menuitem', { name: 'Rotate' }))
		.toBeVisible();
	await expect
		.element(screen.getByRole('menuitem', { name: 'Revoke' }))
		.toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Delete permanently' }))
		.not.toBeInTheDocument();
});

test('Extend calls onextend', async () => {
	const onextend = vi.fn();
	const screen = await render(TokenCard, {
		token: {
			...token,
			status: 'active',
			allowed_actions: ['rotate', 'extend', 'revoke'],
		},
		subtitle: 'ci-runner',
		...handlers,
		onextend,
	});
	const button = screen.getByRole('button', { name: 'Extend deploy' });

	await button.click();
	expect(onextend).toHaveBeenCalledOnce();
});

test('a token at its limit has no Extend, says so, and keeps Rotate beside it', async () => {
	const screen = await render(TokenCard, {
		token: {
			...token,
			status: 'active',
			expires_at: '2099-01-01T00:00:00Z',
			allowed_actions: ['rotate', 'revoke'],
		},
		subtitle: 'ci-runner',
		...handlers,
	});

	await expect
		.element(screen.getByText(/At its limit\. Rotate it before/))
		.toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Extend deploy' }))
		.not.toBeInTheDocument();
	await expect
		.element(screen.getByRole('button', { name: 'Rotate deploy' }))
		.toBeVisible();
});

test('a token the server calls expired offers only Delete permanently', async () => {
	const screen = await render(TokenCard, {
		token: { ...token, status: 'expired', allowed_actions: ['purge'] },
		subtitle: 'ci-runner',
		...handlers,
	});

	await expect
		.element(screen.getByTestId('ttl-badge'))
		.toHaveTextContent('Expired');
	await expect
		.element(screen.getByRole('button', { name: 'Delete permanently' }))
		.toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Rotate' }))
		.not.toBeInTheDocument();
	await expect
		.element(screen.getByRole('button', { name: 'Revoke' }))
		.not.toBeInTheDocument();
});

test('choosing Revoke in the menu calls its handler', async () => {
	const onrevoke = vi.fn();
	const screen = await render(TokenCard, {
		token: {
			...token,
			status: 'active',
			allowed_actions: ['rotate', 'revoke'],
		},
		subtitle: 'ci-runner',
		...handlers,
		onrevoke,
	});

	await screen.getByRole('button', { name: 'More actions for deploy' }).click();
	await screen.getByRole('menuitem', { name: 'Revoke' }).click();

	expect(onrevoke).toHaveBeenCalledOnce();
});

// alrayyes/hush-hush#1251
const inDays = (days: number) =>
	new Date(Date.now() + days * 86_400_000 + 3_600_000).toISOString();

test.each([
	[25, 'Expires in 25 days'],
	[60, '60d left'],
])('a token with %i days left reads %s', async (days, text) => {
	const screen = await render(TokenCard, {
		token: { ...token, status: 'active', expires_at: inDays(days) },
		subtitle: 'ci-runner',
		...handlers,
	});
	const badge = screen.getByTestId('ttl-badge');

	await expect.element(badge).toHaveTextContent(text);
	// The icon goes with the words, never colour alone (WCAG 1.4.1).
	expect(badge.element().querySelector('svg') !== null).toBe(days <= 30);
});

// Two consumers can hold tokens with one description, so the buttons carry the
// consumer too and every accessible name on the page stays unique.
test('a consumer token names its consumer in every button', async () => {
	const screen = await render(TokenCard, {
		token: {
			...token,
			status: 'active',
			allowed_actions: ['rotate', 'extend', 'revoke'],
		},
		subtitle: 'ci-runner',
		showId: true,
		...handlers,
	});

	await expect
		.element(
			screen.getByRole('button', { name: 'Extend deploy for ci-runner' }),
		)
		.toBeVisible();
	await expect
		.element(
			screen.getByRole('button', {
				name: 'More actions for deploy for ci-runner',
			}),
		)
		.toBeVisible();
});
