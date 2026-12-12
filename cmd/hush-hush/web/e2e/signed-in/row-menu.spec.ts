import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import * as age from 'age-encryption';
import { moreButton } from '../row-menu.js';

// alrayyes/hush-hush#1244: a row or card shows Copy and Edit, and keeps the
// rest, Delete among them, in a More menu.
test('a secret row and card keep Delete in a More menu', async ({
	page,
	context,
}) => {
	const csrf =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrf };
	const encrypter = new age.Encrypter();
	encrypter.addRecipient(
		await age.identityToRecipient(await age.generateIdentity()),
	);
	const sealed = await encrypter.encrypt('row menu');
	const created = await page.request.post('/objects', {
		headers,
		data: {
			slug: 'row_menu',
			value: btoa(String.fromCharCode(...sealed)),
		},
	});
	expect(created.ok(), await created.text()).toBe(true);

	try {
		for (const width of [390, 768, 1024, 1280]) {
			await page.setViewportSize({ width, height: 900 });
			await page.goto('/');
			// Below 1024px the list is cards instead of a table.
			const row =
				width < 1024
					? page.getByRole('listitem').filter({ hasText: 'row_menu' })
					: page.getByRole('row', { name: /row_menu/ });
			await expect(row.getByRole('link', { name: 'row_menu' })).toBeVisible();
			await expect(row.getByRole('button', { name: 'Delete' })).toHaveCount(0);
			// The name is as big a target as the buttons, and those keep one line.
			const name = await row
				.getByRole('link', { name: 'row_menu' })
				.boundingBox();
			expect(name?.height).toBeGreaterThanOrEqual(36);
			if (width >= 1024) {
				const edit = await row
					.getByRole('button', { name: 'Edit' })
					.boundingBox();
				const more = await moreButton(row).boundingBox();
				expect(more?.y, `${String(width)}px`).toBe(edit?.y);
			}

			for (const theme of ['light', 'dark']) {
				await page.evaluate(
					(t) => document.documentElement.setAttribute('data-theme', t),
					theme,
				);
				await moreButton(row).click();
				await expect(page.getByRole('menuitem')).toHaveText([
					'Open details',
					'View sealed value',
					'Delete…',
				]);
				await page.waitForFunction(() => document.getAnimations().length === 0);
				const results = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
					.analyze();
				expect(results.violations, `${String(width)}px ${theme}`).toEqual([]);
				await page.keyboard.press('Escape');
				await expect(page.getByRole('menu')).toHaveCount(0);
			}
		}
	} finally {
		await page.request.delete('/objects/row_menu', { headers });
	}
});
