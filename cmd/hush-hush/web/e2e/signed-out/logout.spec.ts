import { expect, test } from '@playwright/test';

// Last of the specs that share the journey's session, since signing out ends
// it for everything before.
test('Sign out leaves for the login page, and a public page then has no nav', async ({
	page,
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	// Settings has the most to ask for, and none of it may go out once the
	// session is gone (#1316).
	await page.goto('/settings');
	await page.waitForLoadState('networkidle');
	const refused: string[] = [];
	page.on('response', (response) => {
		if (response.status() === 401) refused.push(response.url());
	});

	// A page remembered earlier in this tab, which sign-out must forget.
	await page.evaluate(() =>
		sessionStorage.setItem('hush-hush:return-to', '/consumers'),
	);

	// Sign out lives in .topbar-actions, not <nav> - it's an account
	// action, not a navigation link (#294).
	await page.getByRole('button', { name: 'Sign out' }).click();
	await page.waitForURL('/login');
	await page.waitForLoadState('networkidle');
	expect(refused).toEqual([]);

	// #1341: a signed-out visitor who signs in next goes to Secrets, not to a
	// page remembered from before.
	expect(
		await page.evaluate(() => sessionStorage.getItem('hush-hush:return-to')),
	).toBeNull();

	await page.goto('/changelog');
	await expect(page.locator('nav')).toHaveCount(0);
});
