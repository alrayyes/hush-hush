import { expect, test } from '@playwright/test';

// The worker would answer some requests before page.route sees them.
test.use({ serviceWorkers: 'block' });

test('a signed-out visitor sees no nav or page title while the app loads', async ({
	page,
}) => {
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(/\/healthz$/, async (route) => {
		await held;
		await route.continue();
	});

	await page.goto('/settings', { waitUntil: 'commit' });

	const boot = page.locator('#boot');
	await expect(boot.getByRole('status', { name: 'Loading' })).toBeVisible();
	await expect(boot.locator('.boot-nav')).toBeHidden();
	await expect(boot.locator('.boot-title')).toBeHidden();

	release();
	await page.waitForURL('/login');
	await expect(boot).toHaveCount(0);
});
