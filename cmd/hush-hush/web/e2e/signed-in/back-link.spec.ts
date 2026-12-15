import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// alrayyes/hush-hush#1337: signed in, the link names the app page the owner
// came from and goes back in history, and opened directly it falls back to
// Secrets. No lower layer drives the real router and history together.
test('from Settings the link names Settings and returns to it', async ({
	page,
}) => {
	await page.goto('/settings');
	await page.locator('footer a[href="/changelog"]').click();
	await expect(page).toHaveURL(/\/changelog$/);

	const link = page.getByRole('link', { name: '← Settings' });
	await expect(link).toBeVisible();
	await link.click();

	await expect(page).toHaveURL(/\/settings$/);
});

for (const width of [320, 390, 768, 1280]) {
	for (const theme of ['light', 'dark'] as const) {
		test(`opened directly it falls back to Secrets at ${width} in ${theme}`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 844 });
			await page.emulateMedia({ colorScheme: theme });
			await page.goto('/changelog');

			const link = page.getByRole('link', { name: '← Secrets' });
			await expect(link).toBeVisible();
			const results = await new AxeBuilder({ page }).analyze();
			expect(results.violations).toEqual([]);
		});
	}
}
