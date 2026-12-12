import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const violations = async (page: import('@playwright/test').Page) =>
	(await new AxeBuilder({ page }).analyze()).violations;

for (const width of [390, 768, 1280]) {
	for (const theme of ['light', 'dark'] as const) {
		test(`help opens, lists and searches at ${width} ${theme}`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 844 });
			await page.emulateMedia({ colorScheme: theme });
			await page.goto('/settings');
			await page.getByRole('button', { name: 'Help for this page' }).click();
			const panel = page.getByRole('dialog', { name: 'Help' });
			await expect(
				panel.getByRole('heading', { name: 'Settings' }),
			).toBeVisible();
			expect(await violations(page)).toEqual([]);

			await panel.getByRole('button', { name: 'All topics' }).click();
			await panel.getByRole('button', { name: 'Troubleshooting' }).focus();
			await page.keyboard.press('/');
			await expect(
				panel.getByRole('searchbox', { name: 'Search help' }),
			).toBeFocused();
			await page.keyboard.type('token');
			await expect(panel.getByRole('status')).toContainText('results');
			await expect(panel.locator('mark').first()).toBeVisible();
			await expect(panel.getByRole('listitem').first()).toContainText(
				'This page',
			);
			expect(await violations(page)).toEqual([]);

			await panel
				.getByRole('button', { name: 'Bearer tokens and consumer tokens' })
				.click();
			await expect(
				panel.getByRole('heading', {
					name: 'Bearer tokens and consumer tokens',
				}),
			).toBeVisible();
			await panel.getByRole('button', { name: 'Close help' }).click();
			await expect(panel).toHaveCount(0);
		});
	}
}

test('every app page opens its own article', async ({ page }) => {
	for (const [path, title] of [
		['/', 'Working with secrets'],
		['/consumers', 'Consumers and keys'],
		['/audit-log', 'Audit log'],
		['/settings', 'Settings'],
	]) {
		await page.goto(path);
		await page.getByRole('button', { name: 'Help for this page' }).click();
		await expect(
			page.getByRole('dialog').getByRole('heading', { level: 3 }),
		).toHaveText(title);
		await page.keyboard.press('Escape');
	}
});

test('each term has a Learn more link to its article', async ({ page }) => {
	for (const [path, term, title] of [
		['/consumers', 'consumers', 'Consumers and keys'],
		['/settings', 'the recovery phrase', 'Your recovery phrase'],
		[
			'/settings?tab=tokens',
			'bearer and consumer tokens',
			'Bearer tokens and consumer tokens',
		],
	]) {
		await page.goto(path);
		await page
			.getByRole('button', { name: `Learn more about ${term}` })
			.click();
		await expect(
			page.getByRole('dialog').getByRole('heading', { level: 3 }),
		).toHaveText(title);
		await page.keyboard.press('Escape');
	}
});
