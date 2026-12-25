import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import * as age from 'age-encryption';

// alrayyes/hush-hush#1249: Edit puts the details first and the value behind a
// closed disclosure, about 560px wide on a desktop. The field order and focus
// are secret-detail.svelte.spec.ts's.
test('the edit dialog fits, and keeps the value behind a disclosure', async ({
	page,
	context,
}) => {
	const csrfToken =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrfToken };
	const recipient = await age.identityToRecipient(
		await age.generateX25519Identity(),
	);
	const encrypter = new age.Encrypter();
	encrypter.addRecipient(recipient);
	const sealed = await encrypter.encrypt('value of edit_dialog');

	try {
		const created = await page.request.post('/objects', {
			headers,
			data: {
				slug: 'edit_dialog',
				value: Buffer.from(sealed).toString('base64'),
				description: 'Deploy token for the web app.',
				tags: ['ci'],
			},
		});
		expect(created.ok()).toBe(true);

		for (const width of [390, 768, 1280]) {
			await page.setViewportSize({ width, height: 844 });
			await page.goto('/secrets/edit_dialog');
			await page.getByRole('button', { name: 'Edit', exact: true }).click();
			const dialog = page.getByRole('dialog', { name: 'Edit edit_dialog' });

			await expect(dialog.getByLabel('Name', { exact: true })).toBeFocused();
			await expect(dialog.locator('#edit-value')).toBeHidden();
			const summary = dialog.locator('summary');
			expect((await summary.boundingBox())?.height).toBeGreaterThanOrEqual(36);
			await page.waitForFunction(() => document.getAnimations().length === 0);
			const box = await dialog.boundingBox();
			if (width === 1280) {
				expect(box?.width).toBeCloseTo(560, -1);
			}
			expect((box?.x ?? -1) >= 0 && (box?.width ?? 0) <= width).toBe(true);

			for (const theme of ['light', 'dark']) {
				await page.evaluate(
					(t) => document.documentElement.setAttribute('data-theme', t),
					theme,
				);
				await page.waitForFunction(() => document.getAnimations().length === 0);
				const results = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
					.analyze();
				expect(results.violations, `${theme} ${String(width)}`).toEqual([]);

				// And unfolded, then folded again for the next theme.
				await summary.click();
				await expect(dialog.locator('#edit-value')).toBeVisible();
				await page.waitForFunction(() => document.getAnimations().length === 0);
				const open = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
					.analyze();
				expect(open.violations, `${theme} ${String(width)} open`).toEqual([]);
				await summary.click();
			}
		}

		// A failed save is in sight on a short phone, without scrolling.
		await page.setViewportSize({ width: 390, height: 667 });
		await page.goto('/secrets/edit_dialog');
		await page.getByRole('button', { name: 'Edit', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Edit edit_dialog' });
		await page.route('**/objects/edit_dialog*', (route) =>
			route.request().method() === 'PATCH'
				? route.fulfill({ status: 500, json: { error: 'boom' } })
				: route.fallback(),
		);
		await dialog.getByLabel('Description').fill('Changed.');
		await dialog.getByRole('button', { name: 'Save' }).click();
		await expect(dialog.getByRole('alert')).toBeInViewport({ ratio: 1 });
	} finally {
		await page.request.delete('/objects/edit_dialog', { headers });
	}
});
