import { beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import RecoveryPhrase from './RecoveryPhrase.svelte';

const stub = vi.hoisted(() => ({
	getRecoveryStatus: vi.fn(),
	replaceRecoveryPhrase: vi.fn(),
}));

vi.mock('#lib/api.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api.js')>()),
	getRecoveryStatus: stub.getRecoveryStatus,
}));
vi.mock('#lib/auth.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/auth.js')>()),
	replaceRecoveryPhrase: stub.replaceRecoveryPhrase,
}));

beforeEach(() => {
	vi.resetAllMocks();
});

test('says when the phrase was made', async () => {
	stub.getRecoveryStatus.mockResolvedValue({
		hasIdentity: true,
		createdAt: '2026-03-04T10:00:00Z',
	});
	const screen = await render(RecoveryPhrase);

	await expect.element(screen.getByText(/Made on/)).toBeVisible();
});

test('says when the phrase was last used to sign in', async () => {
	stub.getRecoveryStatus.mockResolvedValue({
		hasIdentity: true,
		lastRecoveryAt: '2026-04-05T10:00:00Z',
	});
	const screen = await render(RecoveryPhrase);

	await expect
		.element(screen.getByText(/phrase was used to sign in on/))
		.toBeVisible();
});

test('says nothing about use when the phrase was never used', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: true });
	const screen = await render(RecoveryPhrase);

	await expect.element(screen.getByText(/Made/)).toBeVisible();
	await expect
		.element(screen.getByText(/phrase was used to sign in/))
		.not.toBeInTheDocument();
});

test('says there is none when the account has no identity', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: false });
	const screen = await render(RecoveryPhrase);

	await expect.element(screen.getByText('Not set up.')).toBeVisible();
});

test('offers to make a first phrase when the account has no identity', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: false });
	stub.replaceRecoveryPhrase.mockResolvedValue('one two three');
	const screen = await render(RecoveryPhrase);

	await screen
		.getByRole('button', { name: 'Create a recovery phrase' })
		.click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();

	await expect
		.element(screen.getByLabelText('New recovery phrase words'))
		.toHaveValue('one two three');
});

test('shows the new phrase once and holds the close button until it is saved', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: true });
	stub.replaceRecoveryPhrase.mockResolvedValue(
		'one two three four five six seven eight nine ten eleven twelve',
	);
	const screen = await render(RecoveryPhrase);

	await screen.getByRole('button', { name: 'Create a new phrase' }).click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();

	await expect
		.element(screen.getByLabelText('New recovery phrase words'))
		.toHaveValue(
			'one two three four five six seven eight nine ten eleven twelve',
		);
	const done = screen.getByRole('button', { name: 'Done' });
	await expect.element(done).toBeDisabled();
	await screen.getByRole('checkbox').click();
	await expect.element(done).toBeEnabled();
});

test('shows the reason when no passkey can open the identity', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: true });
	stub.replaceRecoveryPhrase.mockRejectedValue(new Error('No passkey here.'));
	const screen = await render(RecoveryPhrase);

	await screen.getByRole('button', { name: 'Create a new phrase' }).click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();

	await expect
		.element(screen.getByRole('alert'))
		.toHaveTextContent('No passkey here.');
});

test('Escape does not close the dialog while the phrase is unsaved', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: true });
	stub.replaceRecoveryPhrase.mockResolvedValue('one two three');
	const screen = await render(RecoveryPhrase);

	await screen.getByRole('button', { name: 'Create a new phrase' }).click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();
	await userEvent.keyboard('{Escape}');

	await expect
		.element(screen.getByLabelText('New recovery phrase words'))
		.toBeVisible();
	expect(screen.getByRole('button', { name: 'Close' }).query()).toBeNull();
});

test('the dialog cannot be dismissed while the replacement is in flight', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: true });
	stub.replaceRecoveryPhrase.mockReturnValue(new Promise(() => {}));
	const screen = await render(RecoveryPhrase);

	await screen.getByRole('button', { name: 'Create a new phrase' }).click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();
	await userEvent.keyboard('{Escape}');

	await expect
		.element(screen.getByRole('button', { name: 'Confirm with passkey' }))
		.toBeVisible();
	expect(screen.getByRole('button', { name: 'Close' }).query()).toBeNull();
});

test('shows the new date once the replacement is done', async () => {
	stub.getRecoveryStatus
		.mockResolvedValueOnce({ hasIdentity: true })
		.mockResolvedValueOnce({
			hasIdentity: true,
			createdAt: '2026-03-04T10:00:00Z',
		});
	stub.replaceRecoveryPhrase.mockResolvedValue('one two three');
	const screen = await render(RecoveryPhrase);

	await screen.getByRole('button', { name: 'Create a new phrase' }).click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();
	await screen.getByRole('checkbox').click();
	await screen.getByRole('button', { name: 'Done' }).click();

	await expect.element(screen.getByText(/Made on/)).toBeVisible();
});
