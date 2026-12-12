import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ObjectMetadata } from './api';
import DeleteSecretDialog from './DeleteSecretDialog.svelte';

const object = (used_by: string[]) =>
	({ id: '1', slug: 'api_token', used_by, tags: [] }) as ObjectMetadata;

async function openFor(consumers: string[], variant = '') {
	const screen = await render(DeleteSecretDialog, {
		ondeleted: async () => {},
	});
	screen.component.open(object(consumers), variant);
	const dialog = screen.getByRole('alertdialog');
	await expect.element(dialog).toBeVisible();
	return dialog;
}

// alrayyes/hush-hush#1250: whoever is deleting sees who it breaks.
test.each([
	[['a/one'], 'a/one uses this secret. It’ll start failing'],
	[
		['a/one', 'b/two'],
		'a/one and b/two use this secret. They’ll start failing',
	],
	[['a/one', 'b/two', 'c/three'], 'a/one, b/two and c/three use this secret.'],
	[
		['a/one', 'b/two', 'c/three', 'd/four', 'e/five'],
		'a/one, b/two, c/three and 2 more use this secret.',
	],
	[[], 'No consumer is listed for this secret.'],
])('with consumers %j it says %s', async (consumers, sentence) => {
	const dialog = await openFor(consumers);

	expect(dialog.element().textContent?.replace(/\s+/g, ' ')).toContain(
		sentence,
	);
	await expect
		.element(dialog)
		.toHaveAccessibleDescription(/This can’t be undone\./);
	await expect
		.element(dialog.getByRole('button', { name: 'Delete secret' }))
		.toBeVisible();
});

test('deleting one variant of a name says so, on the button too', async () => {
	const dialog = await openFor(['a/one'], 'Variant for a/one');

	await expect
		.element(dialog.getByRole('button', { name: 'Delete variant' }))
		.toBeVisible();
	expect(dialog.element().textContent).toContain('this variant');
});
