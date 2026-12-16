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
	await expect(page).toHaveURL('/settings?tab=recovery');
	await expect(tab('Recovery')).toBeFocused();
	await expect(tab('Recovery')).toHaveCSS('outline-style', 'solid');
	await page.keyboard.press('End');
	await expect(page).toHaveURL('/settings?tab=consumer-tokens');
	await page.keyboard.press('Home');
	await expect(page).toHaveURL('/settings');
	await page.keyboard.press('ArrowLeft');
	await expect(page).toHaveURL('/settings?tab=consumer-tokens');

	await page.reload();
	await expect(tab('Consumer tokens')).toHaveAttribute('aria-selected', 'true');

	for (const size of [
		{ width: 320, height: 640 },
		{ width: 390, height: 844 },
		{ width: 1280, height: 900 },
	]) {
		await page.setViewportSize(size);

		for (const name of [
			'Passkeys',
			'Recovery',
			'Bearer tokens',
			'Consumer tokens',
		]) {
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

// alrayyes/hush-hush#1253: on a phone the tabs are one row. At 390px all four
// fit; narrower than that a label takes a second line.
test('the Settings tabs stay on one row on a phone and open scrolled to the current one', async ({
	page,
}) => {
	const tabs = page.getByRole('tab');
	const tops = () =>
		tabs.evaluateAll((all) =>
			all.map((tab) => Math.round(tab.getBoundingClientRect().top)),
		);

	for (const width of [390, 280]) {
		await page.setViewportSize({ width, height: 844 });
		await page.goto('/settings?tab=consumer-tokens');
		await expect(tabs).toHaveCount(4);
		expect(new Set(await tops()).size, `one row at ${String(width)}px`).toBe(1);
		await expect(
			page.getByRole('tab', { name: 'Consumer tokens' }),
		).toBeInViewport({ ratio: 0.99 }); // subpixel rounding
	}

	// No word spills out of its own tab, and nothing is left to scroll to,
	// at the narrowest phones either side of the common 360px.
	for (const width of [280, 320, 360, 362]) {
		await page.setViewportSize({ width, height: 844 });
		const spills = await tabs.evaluateAll((all) =>
			[...all, all[0].parentElement as Element]
				.filter((el) => el.scrollWidth > el.clientWidth)
				.map((el) => el.textContent?.trim()),
		);
		expect(spills, `at ${String(width)}px`).toEqual([]);
	}

	for (const theme of ['light', 'dark']) {
		await page.evaluate(
			(t) => document.documentElement.setAttribute('data-theme', t),
			theme,
		);
		await page.waitForFunction(() => document.getAnimations().length === 0);
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
			.analyze();
		expect(results.violations, `${theme} 280px`).toEqual([]);
	}
});
