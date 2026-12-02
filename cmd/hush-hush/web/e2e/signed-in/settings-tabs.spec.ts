import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { expectTouchTargets } from '../layout-parity';

// alrayyes/hush-hush#1149: Settings shows one list at a time. Which panel an
// address shows and what each key does are settings.svelte.spec.ts's. What the
// real app proves is that a click or a key reaches the address, a reload keeps
// the tab, and every tab passes axe at phone and desktop widths.
test('each Settings tab is in the address, survives a reload and passes axe', async ({
	page,
}) => {
	await page.goto('/settings');
	const tab = (name: string) => page.getByRole('tab', { name });
	await expect(tab('Passkeys')).toHaveAttribute('aria-selected', 'true');

	await tab('Passkeys').focus();
	await page.keyboard.press('ArrowRight');
	await expect(page).toHaveURL('/settings?tab=tokens');
	await expect(tab('Bearer tokens')).toBeFocused();
	await expect(tab('Bearer tokens')).toHaveCSS('outline-style', 'solid');
	await page.keyboard.press('End');
	await expect(page).toHaveURL('/settings?tab=consumer-tokens');
	await page.keyboard.press('Home');
	await expect(page).toHaveURL('/settings');
	await page.keyboard.press('ArrowLeft');
	await expect(page).toHaveURL('/settings?tab=consumer-tokens');

	await page.reload();
	await expect(tab('Consumer tokens')).toHaveAttribute('aria-selected', 'true');

	for (const size of [
		{ width: 390, height: 844 },
		{ width: 1280, height: 900 },
	]) {
		await page.setViewportSize(size);

		for (const name of ['Passkeys', 'Bearer tokens', 'Consumer tokens']) {
			await tab(name).click();
			await expect(page.getByRole('tabpanel', { name })).toBeVisible();
			await expectTouchTargets([tab(name)]);

			for (const theme of ['light', 'dark']) {
				await page.evaluate(
					(t) => document.documentElement.setAttribute('data-theme', t),
					theme,
				);
				await page.waitForFunction(() => document.getAnimations().length === 0);
				const results = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
					.analyze();
				expect(
					results.violations,
					`${name} ${theme} ${String(size.width)}px`,
				).toEqual([]);
			}
		}
	}
});
