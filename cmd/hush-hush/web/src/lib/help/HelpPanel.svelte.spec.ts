import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import HelpPanel from './HelpPanel.svelte';
import { help, openHelp } from './help.svelte.js';

vi.mock('$app/state', () => ({
	page: { url: new URL('http://hush.test/secrets/release_token') },
}));

describe('the help panel', () => {
	beforeEach(() => {
		help.open = false;
		help.query = '';
		help.article = null;
	});

	it("opens a secret's page on how to fetch it", async () => {
		render(HelpPanel);
		openHelp('fetching');
		await expect
			.element(page.getByRole('heading', { level: 3 }))
			.toHaveTextContent('Fetching a secret');
	});

	it('lists every topic and opens the chosen one', async () => {
		render(HelpPanel);
		openHelp('fetching');
		await page.getByRole('button', { name: 'All topics' }).click();
		await page.getByRole('button', { name: 'Sealed values' }).click();
		await expect
			.element(page.getByRole('heading', { level: 3 }))
			.toHaveTextContent('Sealed values');
	});

	it('puts the search box under "/" and marks this page’s result', async () => {
		render(HelpPanel);
		openHelp('fetching');
		await page.getByRole('button', { name: 'All topics' }).click();
		await userEvent.keyboard('/');
		await expect.element(page.getByLabelText('Search help')).toHaveFocus();
		await userEvent.keyboard('command');
		await expect.element(page.getByText('This page')).toBeVisible();
	});
});
