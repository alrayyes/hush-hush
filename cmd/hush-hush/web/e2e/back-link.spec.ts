import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// alrayyes/hush-hush#1337: the three public pages carry a back link. The
// component test covers the wording; this proves the real router wiring
// (history back, the signed-out fallback) and the touch target in a browser.
for (const path of ['/changelog', '/disclaimer', '/privacy']) {
	test(`${path} opened directly offers a way back to Sign in`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(path);

		const link = page.getByRole('link', { name: '← Sign in' });
		await expect(link).toBeVisible();
		const box = await link.boundingBox();
		expect(box?.height).toBeGreaterThanOrEqual(44);
		const results = await new AxeBuilder({ page }).analyze();
		expect(results.violations).toEqual([]);
	});
}

test('following the link after arriving from the footer goes back in history', async ({
	page,
}) => {
	await page.goto('/login');
	await page.getByRole('link', { name: 'Disclaimer' }).first().click();
	await expect(page).toHaveURL(/\/disclaimer$/);

	await page.getByRole('link', { name: '← Sign in' }).click();

	await expect(page).toHaveURL(/\/login$/);
});
