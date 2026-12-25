import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import * as age from 'age-encryption';
import { expectTouchTargets } from '../layout-parity';

// alrayyes/hush-hush#1245: on a phone only the search row, with its Filters
// button, stays stuck, and nothing focused on the way up hides under it
// (WCAG 2.4.11, technique C43). What the button opens and counts is
// overview.svelte.spec.ts's.
const PHONE = { width: 390, height: 700 };

async function scan(page: Page, label: string) {
	for (const theme of ['light', 'dark']) {
		await page.evaluate(
			(t) => document.documentElement.setAttribute('data-theme', t),
			theme,
		);
		await page.waitForFunction(() => document.getAnimations().length === 0);
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
			.analyze();
		expect(results.violations, `${label} ${theme}`).toEqual([]);
	}
}

test('only the search row stays stuck on a phone, and focus never hides under it', async ({
	page,
	context,
}) => {
	const csrf =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrf };
	const encrypter = new age.Encrypter();
	encrypter.addRecipient(
		await age.identityToRecipient(await age.generateX25519Identity()),
	);
	const value = btoa(
		String.fromCharCode(...(await encrypter.encrypt('sticky'))),
	);
	const slugs = Array.from({ length: 8 }, (_, i) => `sticky_${String(i)}`);

	try {
		for (const slug of slugs) {
			const created = await page.request.post('/objects', {
				headers,
				data: { slug, value, tags: ['sticky'] },
			});
			expect(created.ok(), await created.text()).toBe(true);
		}
		await page.setViewportSize(PHONE);
		await page.goto('/');

		const search = page.getByLabel('Filter secrets');
		const filters = page.getByRole('button', { name: /^Filters/ });
		const tags = page.getByRole('group', { name: 'Filter by tag' });
		await expect(filters).toBeVisible();
		await expect(tags).toBeHidden();
		await expectTouchTargets([filters]);
		await scan(page, 'closed');

		await page.mouse.wheel(0, 900);
		await expect
			.poll(() => page.evaluate(() => window.scrollY))
			.toBeGreaterThan(300);
		await expect(search).toBeInViewport({ ratio: 1 });
		await expect(filters).toBeInViewport({ ratio: 1 });
		const stuck = await page
			.locator('[data-sticky-search]')
			.evaluate((el) => el.getBoundingClientRect().height);
		expect(stuck, 'the stuck block is one row').toBeLessThanOrEqual(64);

		// Opened from the stuck row, the panel comes into view. A real mouse click,
		// because locator.click() first scrolls a stuck button back to its place.
		const pressFilters = async () => {
			const box = await filters.boundingBox();
			if (!box) throw new Error('no Filters button');
			await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		};
		await pressFilters();
		await expect(tags).toBeInViewport({ ratio: 1 });
		await expect(page.getByLabel('Created by')).toBeInViewport({ ratio: 1 });
		await scan(page, 'open');
		await filters.click();
		await expect(tags).toBeHidden();

		// Scrolled so the panel's top is only just under the stuck row, opening it
		// still brings all of it out from under that row. Scroll anchoring is off,
		// as in Safari, so the browser doesn't move the page on its own.
		await page.evaluate(() => {
			document.documentElement.style.overflowAnchor = 'none';
			window.scrollTo(0, 0);
			const panel = document.getElementById('secret-filters');
			window.scrollTo(0, (panel?.getBoundingClientRect().top ?? 0) - 20);
		});
		await pressFilters();
		await expect(tags).toBeVisible();
		const covered = await page.evaluate(() => {
			const panel = document.getElementById('secret-filters');
			const row = document.querySelector('[data-sticky-search]');
			return (
				(row?.getBoundingClientRect().bottom ?? 0) -
				(panel?.getBoundingClientRect().top ?? 0)
			);
		});
		expect(covered, 'pixels of the panel under the row').toBeLessThanOrEqual(0);
		await pressFilters();

		// Shift+Tab from the bottom of the list to the top of it.
		await page
			.getByRole('list', { name: 'Secrets' })
			.getByRole('button', { name: 'Edit', exact: true })
			.last()
			.focus();
		for (let step = 0; step < 30; step++) {
			await page.keyboard.press('Shift+Tab');
			const hidden = await page.evaluate(() => {
				const el = document.activeElement;
				const block = document.querySelector('[data-sticky-search]');
				if (!el || !block?.nextElementSibling || block.contains(el)) return '';
				const box = el.getBoundingClientRect();
				const top = block.getBoundingClientRect().bottom;
				return box.bottom <= top
					? `${el.textContent?.trim() ?? el.tagName} at ${String(box.top)}`
					: '';
			});
			expect(hidden, `step ${String(step)}`).toBe('');
		}

		// From a tablet up the tags need no button.
		for (const width of [768, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			await page.goto('/');
			await expect(tags).toBeVisible();
			await expect(filters).toHaveAttribute('aria-expanded', 'false');
			await scan(page, `${String(width)}px`);
		}
	} finally {
		for (const slug of slugs) {
			await page.request.delete(`/objects/${slug}`, { headers });
		}
	}
});
