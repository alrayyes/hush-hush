import { expect, test } from '@playwright/test';

// SvelteKit runs a layout's load and its page's load side by side, so the
// redirect alone doesn't keep the page's requests from going out (#1316).
for (const path of [
	'/',
	'/secrets/x',
	'/consumers',
	'/audit-log',
	'/settings',
]) {
	test(`a signed-out visit to ${path} asks for nothing protected`, async ({
		page,
	}) => {
		const refused: string[] = [];
		page.on('response', (response) => {
			if (response.status() === 401) refused.push(response.url());
		});

		await page.goto(path);
		await expect(page).toHaveURL('/login');
		await page.waitForLoadState('networkidle');

		expect(refused).toEqual([]);
	});
}
