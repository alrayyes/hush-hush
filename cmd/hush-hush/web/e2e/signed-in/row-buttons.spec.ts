import { expect, test } from '@playwright/test';

// alrayyes/hush-hush#1301: the settings tables' row buttons are 44px for a
// finger (#1241), and 32 to 36px for a mouse on a wide screen.
const TABS = [
	['Passkeys', '/settings'],
	['Bearer tokens', '/settings?tab=tokens'],
	['Consumer tokens', '/settings?tab=consumer-tokens'],
] as const;

test('row buttons are big enough for a finger and compact for a mouse', async ({
	page,
	context,
	browser,
	baseURL,
}) => {
	const csrf =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrf };
	const ids: { path: string; id: string }[] = [];
	const touch = await browser.newContext({
		baseURL,
		storageState: await context.storageState(),
		viewport: { width: 1280, height: 900 },
		hasTouch: true,
		isMobile: true,
	});

	try {
		for (const [path, data] of [
			['/tokens', { description: 'row buttons', ttl_seconds: 86_400 }],
			[
				'/consumer-tokens',
				{
					consumer: 'row-buttons',
					description: 'row buttons',
					ttl_seconds: 86_400,
				},
			],
		] as const) {
			const created = await page.request.post(path, { headers, data });
			expect(created.ok(), await created.text()).toBe(true);
			ids.push({ path, id: ((await created.json()) as { id: string }).id });
		}

		const finger = await touch.newPage();
		const cases = [
			{ name: 'phone', on: page, width: 390, min: 44, max: Infinity },
			{ name: 'mouse', on: page, width: 768, min: 32, max: 36 },
			{ name: 'mouse', on: page, width: 1280, min: 32, max: 36 },
			{ name: 'touch', on: finger, width: 1280, min: 44, max: Infinity },
		];

		for (const { name, on, width, min, max } of cases) {
			await on.setViewportSize({ width, height: 900 });
			for (const [tab, url] of TABS) {
				const where = `${tab}, ${name} ${String(width)}px`;
				await on.goto(url);
				const buttons = on
					.getByRole('tabpanel', { name: tab })
					.getByRole('button', {
						name: /^(Rename|Delete|Rotate|Revoke|Delete permanently)$/,
					});
				await expect(buttons.first(), where).toBeVisible();

				// Buttons animate their size after a resize.
				await expect(async () => {
					const heights = await buttons.evaluateAll((all) =>
						all.map((b) => Math.round(b.getBoundingClientRect().height)),
					);
					expect(Math.min(...heights), where).toBeGreaterThanOrEqual(min);
					expect(Math.max(...heights), where).toBeLessThanOrEqual(max);
				}).toPass({ timeout: 2000 });

				expect(
					await on.evaluate(
						() =>
							document.documentElement.scrollWidth -
							document.documentElement.clientWidth,
					),
					where,
				).toBeLessThanOrEqual(0);
			}
		}
	} finally {
		await touch.close();
		for (const { path, id } of ids) {
			await page.request.delete(`${path}/${id}`, { headers });
			await page.request.delete(`${path}/${id}/purge`, { headers });
		}
	}
});
