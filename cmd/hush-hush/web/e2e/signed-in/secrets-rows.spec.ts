import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import * as age from 'age-encryption';
import { copySealedButton } from '../row-actions.js';

// alrayyes/hush-hush#1408: a Secrets row is pressed to open and has Edit and
// Copy sealed. No lower layer can prove the contrast of its buttons and
// "+N more" chip in both themes, that nothing scrolls sideways at 320px, or
// that a press on the real row lands on the real secret page. What each button
// does is overview.svelte.spec.ts's.
const SLUG = 'row_actions_demo';

test('the list rows have no a11y violations, fit, and open a secret when pressed', async ({
	page,
	context,
}) => {
	const csrf =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrf };
	const recipient = await age.identityToRecipient(
		await age.generateX25519Identity(),
	);
	const encrypter = new age.Encrypter();
	encrypter.addRecipient(recipient);
	const value = btoa(String.fromCharCode(...(await encrypter.encrypt('x'))));
	const created = await page.request.post('/objects', {
		headers,
		data: {
			slug: SLUG,
			value,
			used_by: ['team/a', 'team/b', 'team/c'],
			description: 'a row with extra tags',
			tags: ['one', 'two', 'three', 'four'],
		},
	});
	expect(created.ok()).toBe(true);

	try {
		for (const theme of ['light', 'dark']) {
			for (const width of [320, 390, 1280]) {
				await page.setViewportSize({ width, height: 900 });
				await page.emulateMedia({ colorScheme: theme as 'light' | 'dark' });
				await page.goto('/');
				const row = page
					.locator('li:visible, tr:visible')
					.filter({ hasText: SLUG });
				await expect(copySealedButton(row), `${theme} ${width}`).toBeVisible();
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= window.innerWidth,
					),
					`no sideways scroll, ${theme} ${width}`,
				).toBe(true);
				if (width < 1024) {
					const box = await copySealedButton(row).boundingBox();
					expect(
						box?.height,
						`Copy sealed height at ${width}`,
					).toBeGreaterThanOrEqual(44);
				}
				const results = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
					.analyze();
				expect(results.violations, `${theme} ${width}`).toEqual([]);
			}
		}

		const row = page
			.locator('li:visible, tr:visible')
			.filter({ hasText: SLUG });
		await row.getByText('a row with extra tags').click();
		await page.waitForURL(new RegExp(`/secrets/${SLUG}\\?id=`));
	} finally {
		await page.request.delete(`/objects/${SLUG}`, { headers });
	}
});
