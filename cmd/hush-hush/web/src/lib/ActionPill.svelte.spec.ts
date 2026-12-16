import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ActionPill from './ActionPill.svelte';

test('names the action in words', async () => {
	const screen = await render(ActionPill, { action: 'token_rotate' });

	await expect
		.element(screen.getByTestId('action-pill'))
		.toHaveTextContent('Token rotated');
});

test('a destructive action and a read differ in tone as well as in the word', async () => {
	const screen = await render(ActionPill, { action: 'delete' });
	await render(ActionPill, { action: 'read' });

	const toneOf = (name: string) =>
		screen.getByText(name, { exact: true }).element().className;
	expect(toneOf('Deleted')).toContain('text-error');
	expect(toneOf('Read')).toContain('text-text-muted');
});
