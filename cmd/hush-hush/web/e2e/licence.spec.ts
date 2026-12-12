import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// alrayyes/hush-hush#1257: the GPL is plain text laid out with spaces, so it
// only reads as written in a monospace font.
test('the licence is set in monospace and passes axe in light and dark', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });

	for (const colorScheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme });
		await page.goto('/license');
		await expect(page).toHaveTitle('Licence - hush-hush');
		await expect(
			page.getByRole('heading', { level: 1, name: 'Licence' }),
		).toBeVisible();

		const text = page.locator('pre');
		await expect(text).toContainText('GNU GENERAL PUBLIC LICENSE');
		await expect(text).toHaveCSS('font-family', /mono/i);
		// The centred title stays on one line on a phone.
		const titleLines = await text.evaluate((pre) => {
			const node = pre.firstChild as Text;
			const title = 'GNU GENERAL PUBLIC LICENSE';
			const start = node.data.indexOf(title);
			const range = document.createRange();
			range.setStart(node, start);
			range.setEnd(node, start + title.length);

			return range.getClientRects().length;
		});
		expect(titleLines).toBe(1);
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		);
		expect(overflow).toBeLessThanOrEqual(0);

		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
			.analyze();
		expect(results.violations).toEqual([]);
	}
});
