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

test('says when the phrase was created', async () => {
	stub.getRecoveryStatus.mockResolvedValue({
		hasIdentity: true,
		createdAt: '2026-03-04T10:00:00Z',
	});
	const screen = await render(RecoveryPhrase);

	await expect.element(screen.getByText('Created')).toBeVisible();
	expect(screen.container.querySelector('time')?.getAttribute('datetime')).toBe(
		'2026-03-04T10:00:00Z',
	);
	await expect
		.element(screen.getByText(/Signs you in if you lose every passkey/))
		.toBeVisible();
});

test('says when the phrase was last used to sign in', async () => {
	stub.getRecoveryStatus.mockResolvedValue({
		hasIdentity: true,
		lastRecoveryAt: '2026-04-05T10:00:00Z',
	});
	const screen = await render(RecoveryPhrase);

	const warning = screen.getByText(/phrase was used to sign in\./);
	await expect.element(warning).toBeVisible();
	// The date sits after the sentences, so opening it splits none of them.
	expect(warning.element().querySelector('time')).toBeNull();
	await expect.element(screen.getByText(/^Used/)).toBeVisible();
	expect(screen.container.querySelector('time')?.getAttribute('datetime')).toBe(
		'2026-04-05T10:00:00Z',
	);
});

test('says nothing about use when the phrase was never used', async () => {
	stub.getRecoveryStatus.mockResolvedValue({
		hasIdentity: true,
		createdAt: '2026-03-04T10:00:00Z',
	});
	const screen = await render(RecoveryPhrase);

	await expect.element(screen.getByText('Created')).toBeVisible();
	await expect
		.element(screen.getByText(/phrase was used to sign in/))
		.not.toBeInTheDocument();
});

test('says a phrase with no date is an older kind that cannot sign you in', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: true });
	const screen = await render(RecoveryPhrase);

	await expect
		.element(
			screen.getByText("Your phrase is an older kind that can't sign you in."),
		)
		.toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Create a new phrase' }))
		.toBeVisible();
});

test('says it could not check, and tries again', async () => {
	stub.getRecoveryStatus
		.mockRejectedValueOnce(new Error('offline'))
		.mockResolvedValueOnce({
			hasIdentity: true,
			createdAt: '2026-03-04T10:00:00Z',
		});
	const screen = await render(RecoveryPhrase);

	await expect
		.element(screen.getByText("Couldn't check your recovery phrase."))
		.toBeVisible();
	await screen.getByRole('button', { name: 'Try again' }).click();

	await expect.element(screen.getByText('Created')).toBeVisible();
	await expect
		.element(screen.getByText("Couldn't check your recovery phrase."))
		.not.toBeInTheDocument();
});

test('says it is checking until the status arrives', async () => {
	stub.getRecoveryStatus.mockReturnValue(new Promise(() => {}));
	const screen = await render(RecoveryPhrase);

	await expect.element(screen.getByText('Checking…')).toBeVisible();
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

test('warns before confirming that the old phrase stops working at once', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: true });
	const screen = await render(RecoveryPhrase);

	await screen.getByRole('button', { name: 'Create a new phrase' }).click();

	await expect
		.element(
			screen.getByText(
				/Your old phrase stops working as soon as you confirm\./,
			),
		)
		.toBeVisible();
});

test('says the old phrase no longer works once a replacement is shown', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: true });
	stub.replaceRecoveryPhrase.mockResolvedValue('one two three');
	const screen = await render(RecoveryPhrase);

	await screen.getByRole('button', { name: 'Create a new phrase' }).click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();

	await expect
		.element(screen.getByText(/Your old phrase no longer works\./))
		.toBeVisible();
	await expect
		.element(screen.getByText(/works until you press Done/))
		.not.toBeInTheDocument();
});

test('mentions no old phrase when the first one is made', async () => {
	// The status refresh after the replace reports an identity, so this also
	// pins that "replaced" is read before the call, not after.
	stub.getRecoveryStatus
		.mockResolvedValueOnce({ hasIdentity: false })
		.mockResolvedValue({ hasIdentity: true });
	stub.replaceRecoveryPhrase.mockResolvedValue('one two three');
	const screen = await render(RecoveryPhrase);

	await screen
		.getByRole('button', { name: 'Create a recovery phrase' })
		.click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();

	await expect
		.element(screen.getByLabelText('New recovery phrase words'))
		.toBeVisible();
	await expect.element(screen.getByText(/old phrase/)).not.toBeInTheDocument();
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

	await expect.element(screen.getByText(/older kind/)).toBeVisible();
	await screen.getByRole('button', { name: 'Create a new phrase' }).click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();
	await screen.getByRole('checkbox').click();
	await screen.getByRole('button', { name: 'Done' }).click();

	await expect.element(screen.getByText('Created')).toBeVisible();
	await expect.element(screen.getByText(/older kind/)).not.toBeInTheDocument();
});

test('tells its page after each read and after a new phrase, so a marker follows', async () => {
	stub.getRecoveryStatus.mockResolvedValue({ hasIdentity: false });
	stub.replaceRecoveryPhrase.mockResolvedValue('one two three');
	const onchange = vi.fn();
	const screen = await render(RecoveryPhrase, { onchange });

	await expect.element(screen.getByText('Not set up.')).toBeVisible();
	expect(onchange).toHaveBeenCalledTimes(1);
	await screen
		.getByRole('button', { name: 'Create a recovery phrase' })
		.click();
	await screen.getByRole('button', { name: 'Confirm with passkey' }).click();

	await vi.waitFor(() => expect(onchange).toHaveBeenCalledTimes(2));
});
