import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ApiError } from '#lib/api.js';
import ExtendDialog from './ExtendDialog.svelte';

const day = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * day).toISOString();
const token = {
	id: 't1',
	description: 'deploy',
	expires_at: at(10),
	extendable_until: at(365),
};

const props = (extend = vi.fn(), over = {}) => ({
	open: true,
	token,
	extend,
	onextended: vi.fn(),
	oncreate: vi.fn(),
	...over,
});

test('asks for days from today, defaults to 90 and always warns about a leak', async () => {
	const screen = await render(ExtendDialog, props());

	await expect
		.element(screen.getByLabelText('Days from today'))
		.toHaveValue(90);
	await expect.element(screen.getByText(/New expiry:/)).toBeVisible();
	await expect
		.element(screen.getByText(/If this token may have leaked/))
		.toBeVisible();
	await expect
		.element(screen.getByText(/That's the limit/))
		.not.toBeInTheDocument();
});

test('says when the choice reaches the limit', async () => {
	const screen = await render(
		ExtendDialog,
		props(vi.fn(), { token: { ...token, extendable_until: at(30) } }),
	);

	await expect.element(screen.getByText(/That's the limit/)).toBeVisible();
});

test('sends the days as seconds and shows the expiry the server returns', async () => {
	const extend = vi
		.fn()
		.mockResolvedValue({ expires_at: '2030-05-05T00:00:00Z' });
	const screen = await render(ExtendDialog, props(extend));

	await screen.getByRole('button', { name: 'Extend', exact: true }).click();

	expect(extend).toHaveBeenCalledWith('t1', 90 * 86_400);
	await expect.element(screen.getByText('Token extended')).toBeVisible();
	await expect.element(screen.getByText(/2030/)).toBeVisible();
});

test('a 409 says the token cannot be extended, offers Close and a new token, and refreshes the list', async () => {
	const extend = vi
		.fn()
		.mockRejectedValue(new ApiError(409, 'token is not active'));
	const oncreate = vi.fn();
	const onextended = vi.fn();
	const screen = await render(
		ExtendDialog,
		props(extend, { oncreate, onextended }),
	);

	await screen.getByRole('button', { name: 'Extend', exact: true }).click();

	await expect
		.element(screen.getByText("This token can't be extended"))
		.toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Close', exact: true }).first())
		.toBeVisible();
	expect(onextended).toHaveBeenCalledOnce();
	await screen.getByRole('button', { name: 'Create a new token' }).click();
	expect(oncreate).toHaveBeenCalledOnce();
});

test("another error shows the server's message and keeps the form", async () => {
	const extend = vi
		.fn()
		.mockRejectedValue(new ApiError(422, 'this one can’t go past 2027-01-01'));
	const screen = await render(ExtendDialog, props(extend));

	await screen.getByRole('button', { name: 'Extend', exact: true }).click();

	await expect
		.element(screen.getByRole('alert').first())
		.toHaveTextContent('this one can’t go past 2027-01-01');
	await expect.element(screen.getByLabelText('Days from today')).toBeVisible();
});

test('the days field starts a day past what is left, so a shorter one is not offered', async () => {
	const screen = await render(ExtendDialog, props());

	await expect
		.element(screen.getByLabelText('Days from today'))
		.toHaveAttribute('min', '10');
});
