import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// alrayyes/hush-hush#1354: the rows, the partial failure and the keyboard are
// BulkExtendDialog.svelte.spec.ts's. What only the real stack proves is that
// the button appears on the tab, one request per token reaches the server's
// extend endpoint, the replies change the stored dates, and the dialog fits
// every width in both themes.
test('extend expiring tokens together from the consumer tab', async ({
	page,
	context,
}) => {
	// Four widths, two themes and an axe pass each, on a busy runner.
	test.slow();
	const csrf = (await context.cookies()).find((c) => c.name === 'csrf_token');
	const headers = { 'X-CSRF-Token': csrf?.value ?? '' };
	const made: string[] = [];
	const consumer = 'bulk/extend';

	try {
		for (const description of ['000 bulk one', '000 bulk two']) {
			const created = await page.request.post('/consumer-tokens', {
				headers,
				data: { consumer, description, ttl_seconds: 10 * 86_400 },
			});
			expect(created.ok(), await created.text()).toBe(true);
			made.push(((await created.json()) as { id: string }).id);
		}

		const url = `/settings?tab=consumer-tokens&consumer=${encodeURIComponent(consumer)}`;
		for (const width of [320, 390, 768, 1280]) {
			await page.setViewportSize({ width, height: 900 });
			await page.goto(url);
			await page.getByRole('button', { name: 'Extend expiring (2)' }).click();
			const dialog = page.getByRole('dialog');
			await expect(dialog).toContainText('000 bulk one');
			await expect(dialog).toContainText('may have leaked');
			expect(
				await page.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						document.documentElement.clientWidth,
				),
				`no horizontal scroll at ${String(width)}px`,
			).toBe(true);
			for (const item of await dialog.getByRole('listitem').all()) {
				const box = await item.boundingBox();
				expect(
					box?.height ?? 0,
					`row height at ${String(width)}px`,
				).toBeGreaterThanOrEqual(44);
			}
			for (const theme of ['light', 'dark']) {
				await page.evaluate(
					(t) => document.documentElement.setAttribute('data-theme', t),
					theme,
				);
				// Colours transition on a theme switch, and axe would sample one
				// mid-way as a false contrast failure.
				await page.waitForFunction(() => document.getAnimations().length === 0);
				const results = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
					.analyze();
				expect(results.violations, `${theme} ${String(width)}px`).toEqual([]);
			}
			await page.keyboard.press('Escape');
		}

		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto(url);
		await page.getByRole('button', { name: 'Extend expiring (2)' }).click();
		await page.getByLabel('Days from today').fill('120');
		await page.getByRole('button', { name: 'Extend 2 tokens' }).click();
		await expect(page.getByText('2 tokens extended')).toBeVisible();

		const listed = (await (
			await page.request.get('/consumer-tokens')
		).json()) as {
			id: string;
			expires_at: string;
		}[];
		for (const id of made) {
			const left =
				(Date.parse(listed.find((t) => t.id === id)?.expires_at ?? '') -
					Date.now()) /
				86_400_000;
			expect(left).toBeGreaterThan(115);
		}
	} finally {
		for (const id of made) {
			await page.request.delete(`/consumer-tokens/${id}`, { headers });
			await page.request.delete(`/consumer-tokens/${id}/purge`, { headers });
		}
	}
});
