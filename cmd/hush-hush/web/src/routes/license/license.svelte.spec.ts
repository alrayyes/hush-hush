import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';

test('says so, spelt like the rest of the site, when there is no licence text', async () => {
	render(Page, { data: { license: '' } as never });

	await expect
		.element(page.getByText('No licence text available.'))
		.toBeVisible();
});
