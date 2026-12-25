import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import * as age from 'age-encryption';

// alrayyes/hush-hush#1256: opening a consumer keeps the reader in Consumers,
// with the way back to the list they left.
test('a consumer view names the consumer and goes back to the same list', async ({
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
	const sealed = await encrypter.encrypt('value');

	try {
		const created = await page.request.post('/objects', {
			headers,
			data: {
				slug: 'consumer_view_secret',
				value: btoa(String.fromCharCode(...sealed)),
				used_by: ['view/consumer'],
			},
		});
		expect(created.ok()).toBe(true);

		for (const width of [390, 768, 1280]) {
			await page.setViewportSize({ width, height: 844 });
			await page.goto('/consumers?q=view%2F&sort=secrets&order=desc');
			await page
				.getByRole('link', { name: 'view/consumer', exact: true })
				.filter({ visible: true })
				.click();

			await expect(page.getByRole('heading', { level: 1 })).toHaveText(
				'Secrets for view/consumer',
			);
			await expect(
				page.getByRole('button', { name: /^Filters/ }),
			).toHaveAttribute('aria-expanded', 'false');
			const primary = page.locator('[aria-current="page"]:visible');
			await expect(primary).toHaveText(/Consumers/);

			const back = page.getByRole('link', { name: '← Consumers' });
			if (width === 390) {
				expect((await back.boundingBox())?.height).toBeGreaterThanOrEqual(44);
			}
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth,
				),
			).toBe(true);
			for (const theme of ['light', 'dark']) {
				await page.evaluate(
					(t) => document.documentElement.setAttribute('data-theme', t),
					theme,
				);
				await page.waitForFunction(() => document.getAnimations().length === 0);
				const results = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
					.analyze();
				expect(results.violations, `${theme} ${width}`).toEqual([]);
			}

			await back.click();
			await expect(page).toHaveURL(
				/\/consumers\?q=view%2F&sort=secrets&order=desc$/,
			);
		}
	} finally {
		await page.request.delete('/objects/consumer_view_secret', { headers });
		await page.request.delete('/consumers/view%2Fconsumer', { headers });
	}
});
