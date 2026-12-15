import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ApiError } from '#lib/api.js';
import BulkExtendDialog from './BulkExtendDialog.svelte';

const day = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * day).toISOString();
const row = (id: string, over = {}) => ({
	id,
	description: `job ${id}`,
	consumer: 'ci',
	expires_at: at(5),
	extendable_until: at(365),
	...over,
});

const props = (extend = vi.fn(), over = {}) => ({
	open: true,
	tokens: [row('a'), row('b'), row('c')],
	atLimit: [],
	extend,
	onextended: vi.fn(),
	...over,
});

const ok = () =>
	vi.fn().mockResolvedValue({ expires_at: '2030-05-05T00:00:00Z' });

test('lists every token ticked, asks for days and always warns about a leak', async () => {
	const screen = await render(BulkExtendDialog, props());

	await expect.element(screen.getByLabelText('job a')).toBeChecked();
	await expect.element(screen.getByLabelText('job c')).toBeChecked();
	await expect
		.element(screen.getByLabelText('Days from today'))
		.toHaveValue(90);
	await expect
		.element(screen.getByText(/If one of these may have leaked/))
		.toBeVisible();
});

test('names the tokens at their limit in an amber message and does not list them', async () => {
	const screen = await render(
		BulkExtendDialog,
		props(vi.fn(), { atLimit: [{ id: 'z', description: 'old job' }] }),
	);

	await expect
		.element(screen.getByText(/old job is at its limit/))
		.toBeVisible();
	await expect
		.element(screen.getByLabelText('old job'))
		.not.toBeInTheDocument();
});

test('marks a row whose date is held to its limit', async () => {
	const screen = await render(
		BulkExtendDialog,
		props(vi.fn(), { tokens: [row('a', { extendable_until: at(30) })] }),
	);

	await expect.element(screen.getByText(/\(its limit\)/)).toBeVisible();
});

test('sends one request per ticked token, in seconds', async () => {
	const extend = ok();
	const screen = await render(BulkExtendDialog, props(extend));

	await screen.getByLabelText('job b').click();
	await screen.getByRole('button', { name: 'Extend 2 tokens' }).click();

	expect(extend.mock.calls).toEqual([
		['a', 90 * 86_400],
		['c', 90 * 86_400],
	]);
	await expect.element(screen.getByText('2 tokens extended')).toBeVisible();
});

test('a partial failure lists only the failed tokens and says the rest were extended', async () => {
	const extend = vi.fn(async (id: string) => {
		if (id === 'b') throw new ApiError(409, 'revoked');
		if (id === 'c') throw new ApiError(500, 'boom');

		return { expires_at: '2030-05-05T00:00:00Z' };
	});
	const screen = await render(BulkExtendDialog, props(extend));

	await screen.getByRole('button', { name: 'Extend 3 tokens' }).click();

	await expect
		.element(screen.getByText("2 of 3 tokens weren't extended"))
		.toBeVisible();
	await expect
		.element(screen.getByText('The other one was extended.'))
		.toBeVisible();
	await expect.element(screen.getByText('job a')).not.toBeInTheDocument();
	await expect.element(screen.getByLabelText('job b')).not.toBeInTheDocument();
	await expect.element(screen.getByLabelText('job c')).toBeChecked();
});

test('a failed row ties its message to the row', async () => {
	const extend = vi.fn().mockRejectedValue(new ApiError(500, 'boom'));
	const screen = await render(
		BulkExtendDialog,
		props(extend, { tokens: [row('a')] }),
	);

	await screen.getByRole('button', { name: 'Extend 1 token' }).click();

	await expect
		.element(screen.getByLabelText('job a'))
		.toHaveAttribute('aria-describedby', 'bulk-a-msg');
	await expect.element(screen.getByText('boom')).toBeVisible();
});

test('Try again sends only the token that failed with a server error', async () => {
	const extend = vi
		.fn()
		.mockResolvedValueOnce({ expires_at: '2030-05-05T00:00:00Z' })
		.mockRejectedValueOnce(new ApiError(500, 'boom'))
		.mockResolvedValue({ expires_at: '2030-05-05T00:00:00Z' });
	const screen = await render(
		BulkExtendDialog,
		props(extend, { tokens: [row('a'), row('b')] }),
	);

	await screen.getByRole('button', { name: 'Extend 2 tokens' }).click();
	await screen.getByRole('button', { name: 'Try 1 token again' }).click();

	expect(extend).toHaveBeenCalledTimes(3);
	expect(extend.mock.calls[2][0]).toBe('b');
	await expect.element(screen.getByText('2 tokens extended')).toBeVisible();
});

test('every checkbox is reachable by keyboard and the last one scrolls into view', async () => {
	const many = Array.from({ length: 14 }, (_, i) => row(`t${String(i)}`));
	const screen = await render(
		BulkExtendDialog,
		props(vi.fn(), { tokens: many }),
	);
	const last = screen.getByLabelText('job t13');

	(last.element() as HTMLElement).focus();

	const list = screen
		.getByRole('list', { name: 'Tokens to extend' })
		.element() as HTMLElement;
	const box = (last.element() as HTMLElement).getBoundingClientRect();
	const frame = list.getBoundingClientRect();
	expect(box.bottom).toBeLessThanOrEqual(frame.bottom + 1);
});

test('the results stay up when the list refreshes without the extended tokens', async () => {
	const extend = vi.fn(async (id: string) => {
		if (id === 'b') throw new ApiError(500, 'boom');

		return { expires_at: '2030-05-05T00:00:00Z' };
	});
	const screen = await render(
		BulkExtendDialog,
		props(extend, { tokens: [row('a'), row('b')] }),
	);

	await screen.getByRole('button', { name: 'Extend 2 tokens' }).click();
	await screen.rerender({ tokens: [row('b')] });

	await expect
		.element(screen.getByText("1 of 2 tokens weren't extended"))
		.toBeVisible();
});

test('Try again sends only the failed tokens that are still ticked', async () => {
	const extend = vi.fn(async (id: string) => {
		if (id === 'a') return { expires_at: '2030-05-05T00:00:00Z' };
		throw new ApiError(500, 'boom');
	});
	const screen = await render(BulkExtendDialog, props(extend));

	await screen.getByRole('button', { name: 'Extend 3 tokens' }).click();
	await screen.getByLabelText('job c').click();
	await screen.getByRole('button', { name: 'Try 1 token again' }).click();

	expect(extend.mock.calls.slice(3).map((call) => call[0])).toEqual(['b']);
});

test('focus moves to the button that closes the results', async () => {
	const screen = await render(
		BulkExtendDialog,
		props(ok(), { tokens: [row('a'), row('b')] }),
	);

	await screen.getByRole('button', { name: 'Extend 2 tokens' }).click();

	await expect
		.element(screen.getByRole('button', { name: 'Done' }))
		.toHaveFocus();
});

test('says nothing about success while the requests are still in flight', async () => {
	let release: (value: { expires_at: string }) => void = () => {};
	const extend = vi.fn(
		() =>
			new Promise<{ expires_at: string }>((resolve) => {
				release = resolve;
			}),
	);
	const screen = await render(
		BulkExtendDialog,
		props(extend, { tokens: [row('a')] }),
	);

	await screen.getByRole('button', { name: 'Extend 1 token' }).click();

	await expect
		.element(screen.getByText('1 token extended'))
		.not.toBeInTheDocument();
	release({ expires_at: '2030-05-05T00:00:00Z' });
	await expect.element(screen.getByText('1 token extended')).toBeVisible();
});
