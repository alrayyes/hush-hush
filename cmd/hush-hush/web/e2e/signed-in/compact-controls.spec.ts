import { type Browser, expect, type Page, test } from '@playwright/test';
import { SESSION_FILE } from '../session';

// alrayyes/hush-hush#1241: 44px controls suit a finger and look oversized under
// a mouse. Which one applies depends on the pointer, so it needs a browser.
async function heights(page: Page) {
	await page.goto('/audit-log');
	const exportCSV = await page
		.getByRole('button', { name: 'Export CSV' })
		.boundingBox();

	await page.goto('/changelog');
	const copy = await page
		.getByRole('button', { name: /^Copy/ })
		.first()
		.boundingBox();

	await page.goto('/');
	const filter = await page.getByLabel('Filter secrets').boundingBox();
	const filters = await page
		.getByRole('button', { name: 'Filters' })
		.boundingBox();

	return {
		exportCSV: exportCSV?.height,
		copy: copy?.height,
		filter: filter?.height,
		filters: filters?.height,
	};
}

async function on(browser: Browser, width: number, touch: boolean) {
	const context = await browser.newContext({
		storageState: SESSION_FILE,
		viewport: { width, height: 800 },
		hasTouch: touch,
		isMobile: touch,
	});
	const result = await heights(await context.newPage());
	await context.close();

	return result;
}

test('a mouse on a wide screen gets compact controls', async ({ browser }) => {
	const size = await on(browser, 1280, false);

	for (const height of Object.values(size)) {
		expect(height).toBeGreaterThanOrEqual(32);
		expect(height).toBeLessThanOrEqual(36);
	}
});

for (const [name, width, touch] of [
	['a touch screen', 1280, true],
	['a phone width', 390, false],
] as const) {
	test(`${name} keeps controls at least 44px`, async ({ browser }) => {
		const size = await on(browser, width, touch);

		for (const height of Object.values(size)) {
			expect(height).toBeGreaterThanOrEqual(44);
		}
	});
}

// No target is under 24px at any width: the "×" that drops a filter was 10px
// wide.
test('a filter chip can be removed with a 24px target', async ({ page }) => {
	await page.goto('/audit-log');
	await page.getByRole('combobox', { name: 'Actor' }).click();
	await page.getByRole('option', { name: 'admin', exact: true }).click();

	const box = await page
		.getByRole('button', { name: 'Remove actor filter' })
		.boundingBox();
	expect(box?.width).toBeGreaterThanOrEqual(24);
	expect(box?.height).toBeGreaterThanOrEqual(24);
});
