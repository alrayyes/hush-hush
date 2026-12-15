import { beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ApiError } from '#lib/api.js';
import { goto } from '$app/navigation';
import Page from './+page.svelte';

// The three calls are stood in for, so each test picks the step and the
// failure it needs. The page owns the words, the steps and the wording.
const stub = vi.hoisted(() => ({
	proveRecoveryPhrase: vi.fn(),
	createRecoveryPasskey: vi.fn(),
	commitRecovery: vi.fn(),
}));

vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidate: vi.fn() }));
vi.mock('#lib/recovery-signin.js', () => stub);

const PHRASE = `${'abandon '.repeat(11)}about`;
const NEW_PHRASE = `${'legal '.repeat(11)}yellow`;

beforeEach(() => {
	for (const fn of Object.values(stub)) fn.mockReset();
	vi.mocked(goto).mockReset();
	stub.proveRecoveryPhrase.mockResolvedValue({ ceremonyId: 'c' });
	stub.createRecoveryPasskey.mockResolvedValue({ newPhrase: NEW_PHRASE });
	stub.commitRecovery.mockResolvedValue(undefined);
	sessionStorage.clear();
});

async function enterPhrase(screen: Awaited<ReturnType<typeof render>>) {
	const first = screen.getByRole('textbox', { name: 'Word 1' });
	await first.fill(PHRASE);
}

test('it asks for twelve words and holds Continue back', async () => {
	const screen = await render(Page);

	await expect
		.element(screen.getByRole('textbox', { name: 'Word 12' }))
		.toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Continue' }))
		.toBeDisabled();
});

test('a word that is not on the list is flagged before anything is sent', async () => {
	const screen = await render(Page);

	await screen.getByRole('textbox', { name: 'Word 1' }).fill('abandonn');
	await screen.getByRole('textbox', { name: 'Word 2' }).click();

	await expect
		.element(screen.getByText('Word 1 is not a recovery word.'))
		.toBeVisible();
	expect(stub.proveRecoveryPhrase).not.toHaveBeenCalled();
});

test('pasting the whole phrase into the first box fills every box', async () => {
	const screen = await render(Page);
	await enterPhrase(screen);

	await expect
		.element(screen.getByRole('textbox', { name: 'Word 12' }))
		.toHaveValue('about');
	await expect
		.element(screen.getByRole('button', { name: 'Continue' }))
		.toBeEnabled();
});

test('Continue proves the phrase and moves to the passkey step', async () => {
	const screen = await render(Page);
	await enterPhrase(screen);

	await screen.getByRole('button', { name: 'Continue' }).click();

	expect(stub.proveRecoveryPhrase).toHaveBeenCalledWith(PHRASE);
	await expect
		.element(screen.getByRole('button', { name: 'Create a new passkey' }))
		.toBeVisible();
});

test('a refused phrase says so and stays on the words', async () => {
	stub.proveRecoveryPhrase.mockRejectedValue(new ApiError(401, 'no'));
	const screen = await render(Page);
	await enterPhrase(screen);

	await screen.getByRole('button', { name: 'Continue' }).click();

	const alert = screen.getByRole('alert');
	await expect
		.poll(() => alert.element().textContent)
		.toContain("That phrase didn't work");
	await expect
		.element(screen.getByRole('textbox', { name: 'Word 1' }))
		.toBeVisible();
});

async function toSaveStep(screen: Awaited<ReturnType<typeof render>>) {
	await enterPhrase(screen);
	await screen.getByRole('button', { name: 'Continue' }).click();
	await screen.getByRole('button', { name: 'Create a new passkey' }).click();
}

test('the new phrase is shown once and nothing is committed yet', async () => {
	const screen = await render(Page);
	await toSaveStep(screen);

	await expect
		.element(screen.getByRole('checkbox', { name: /saved this phrase/ }))
		.toBeVisible();
	expect(stub.commitRecovery).not.toHaveBeenCalled();
});

test('Finish waits for the saved box', async () => {
	const screen = await render(Page);
	await toSaveStep(screen);

	await expect
		.element(screen.getByRole('button', { name: 'Finish and sign in' }))
		.toBeDisabled();
});

test('Finish commits once and carries on to the app', async () => {
	const screen = await render(Page);
	await toSaveStep(screen);

	await screen.getByRole('checkbox', { name: /saved this phrase/ }).click();
	await screen.getByRole('button', { name: 'Finish and sign in' }).click();

	expect(stub.commitRecovery).toHaveBeenCalledTimes(1);
	expect(goto).toHaveBeenCalled();
});

test('a ceremony that ran out says nothing changed', async () => {
	stub.commitRecovery.mockRejectedValue(new ApiError(401, 'no'));
	const screen = await render(Page);
	await toSaveStep(screen);

	await screen.getByRole('checkbox', { name: /saved this phrase/ }).click();
	await screen.getByRole('button', { name: 'Finish and sign in' }).click();

	const alert = screen.getByRole('alert');
	await expect
		.poll(() => alert.element().textContent)
		.toContain('so nothing changed');
});

test('a ceremony that ran out sends the visitor back to the words', async () => {
	stub.commitRecovery.mockRejectedValue(new ApiError(401, 'no'));
	const screen = await render(Page);
	await toSaveStep(screen);

	await screen.getByRole('checkbox', { name: /saved this phrase/ }).click();
	await screen.getByRole('button', { name: 'Finish and sign in' }).click();

	await expect
		.element(screen.getByRole('button', { name: 'Continue' }))
		.toBeVisible();
});
