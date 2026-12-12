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
	await expect(
		boot.getByRole('status').filter({ hasText: 'Loading' }),
	).toBeVisible();
	await expect(boot.locator('.boot-nav')).toBeHidden();
	await expect(boot.locator('.boot-title')).toBeHidden();

	release();
	await page.waitForURL('/login');
	await expect(boot).toHaveCount(0);
});

test('a shell whose scripts never arrive offers a reload', async ({ page }) => {
	await page.clock.install();
	await page.route('**/_app/**/*.js', (route) => route.abort());
	await page.goto('/login');
	await expect(page.locator('#boot').getByText('Reload the page')).toBeVisible({
		timeout: 20_000,
	});
});

test.describe('without JavaScript', () => {
	test.use({ javaScriptEnabled: false });

	test('the page says it needs JavaScript instead of loading for ever', async ({
		page,
	}) => {
		await page.goto('/login');
		// getByText skips noscript, so the line is found by its place.
		await expect(page.locator('noscript p')).toBeVisible();
		await expect(page.locator('noscript p')).toContainText('needs JavaScript');
		await expect(page.locator('#boot')).toBeHidden();
	});
});
