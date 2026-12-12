import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import * as age from 'age-encryption';

// alrayyes/hush-hush#1243: a secret's own page titles it, shows its details and
// carries its actions. What each part says is secret-detail.svelte.spec.ts's.
// This walks it against the real server: both themes and three widths, then
// the delete, which lands on the list.
const SLUG = 'secret_page_walk';

async function accessible(page: Page, state: string) {
	await page.waitForFunction(() => document.getAnimations().length === 0);
	const results = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
		.analyze();
	expect(results.violations, state).toEqual([]);
}

test('a secret page shows its details and deletes back to the list', async ({
	page,
	context,
}) => {
	const csrfToken =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrfToken };
	const encrypter = new age.Encrypter();
	encrypter.addRecipient(
		await age.identityToRecipient(await age.generateIdentity()),
	);
	const value = btoa(String.fromCharCode(...(await encrypter.encrypt('x'))));

	const created = await page.request.post('/objects', {
		headers,
		data: {
			slug: SLUG,
			value,
			description: 'Walked by the secret page test.',
			used_by: ['consumer_page'],
			tags: ['ci'],
		},
	});
	expect(created.ok()).toBe(true);

	try {
		await page.goto(`/secrets/${SLUG}`);
		await expect(
			page.getByRole('heading', { level: 1, name: SLUG }),
		).toBeVisible();

		for (const theme of ['light', 'dark']) {
			// The session's stored theme wins over the OS setting, so set it here.
			await page.evaluate(
				(t) => document.documentElement.setAttribute('data-theme', t),
				theme,
			);
			for (const width of [390, 768, 1280]) {
				await page.setViewportSize({ width, height: 800 });
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= window.innerWidth,
					),
					`no sideways scroll at ${width}`,
				).toBe(true);
				await accessible(page, `${theme} at ${width}`);
			}

			await page.getByRole('button', { name: 'More actions' }).click();
			await expect(page.getByRole('menu')).toBeVisible();
			await accessible(page, `${theme}, menu open`);
			await page.keyboard.press('Escape');
			await expect(page.getByRole('menu')).toBeHidden();
		}

		await page.getByRole('button', { name: 'More actions' }).click();
		await page.getByRole('menuitem', { name: 'Delete…' }).click();
		const confirm = page.getByRole('alertdialog', { name: `Delete ${SLUG}?` });
		await confirm.getByRole('button', { name: 'Delete', exact: true }).click();

		await page.waitForURL((url) => url.pathname === '/');
		await expect(page.getByRole('cell', { name: SLUG })).toHaveCount(0);
	} finally {
		// Gone already unless the walk stopped partway.
		await page.request.delete(`/objects/${SLUG}`, { headers });
	}
});
