import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

// alrayyes/hush-hush#1251: the wording, the threshold and the count are
// tokens.spec.ts's and settings.svelte.spec.ts's. What the real app proves is
// that both layouts carry the warning and the tab its count, at each width, in
// both themes, without pushing the page sideways.
const LISTS = [
	{
		path: '/tokens',
		tab: 'Bearer tokens',
		query: 'tokens',
		sort: 'token_sort',
		body: {},
	},
	{
		path: '/consumer-tokens',
		tab: 'Consumer tokens',
		// Only this spec's rows: another's revoked token widens the table at 768px.
		query: 'consumer-tokens&consumer=expiry/warning',
		sort: 'consumer_token_sort',
		body: { consumer: 'expiry/warning' },
	},
] as const;

async function countExpiring(page: Page, path: string) {
	const listed = (await (await page.request.get(path)).json()) as {
		status: string;
		expires_at: string;
	}[];

	return listed.filter(
		(t) =>
			t.status === 'active' &&
			Date.parse(t.expires_at) - Date.now() <= 30 * 86_400_000,
	).length;
}

async function expectAccessible(page: Page, where: string) {
	for (const theme of ['light', 'dark']) {
		await page.evaluate(
			(t) => document.documentElement.setAttribute('data-theme', t),
			theme,
		);
		await page.waitForFunction(() => document.getAnimations().length === 0);
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
			.analyze();
		expect(results.violations, `${theme} ${where}`).toEqual([]);
	}
}

async function expectWarning(page: Page, width: number) {
	const panel = page.getByRole('tabpanel');
	const rows = panel.getByRole(width < 768 ? 'listitem' : 'row');
	const soon = rows.filter({ hasText: '000 expiry soon' });
	await expect(soon).toContainText('Expires in 9 days');
	await expect(soon.locator('svg.lucide-triangle-alert')).toBeVisible();
	const far = rows.filter({ hasText: '000 expiry far' });
	await expect(far).toBeVisible();
	await expect(far).not.toContainText('Expires in');
}

test('a token near expiry is marked in the table and the card, and counted on its tab', async ({
	page,
	context,
}) => {
	const csrf = (await context.cookies()).find((c) => c.name === 'csrf_token');
	const headers = { 'X-CSRF-Token': csrf?.value ?? '' };
	const made: string[] = [];

	try {
		// Digits sort ahead of letters, and the list is sorted by description, so
		// both are on the first page whatever other specs left behind.
		for (const [description, days] of [
			['000 expiry soon', 10],
			['000 expiry far', 60],
		] as const) {
			for (const { path, body } of LISTS) {
				const created = await page.request.post(path, {
					headers,
					data: { ...body, description, ttl_seconds: days * 86_400 },
				});
				expect(created.ok(), await created.text()).toBe(true);
				const { id } = (await created.json()) as { id: string };
				made.push(`${path}/${id}`);
			}
		}

		for (const { path, tab, query, sort } of LISTS) {
			const expiring = await countExpiring(page, path);

			for (const width of [390, 768, 1280]) {
				await page.setViewportSize({ width, height: 900 });
				await page.goto(`/settings?tab=${query}&${sort}=description`);
				await expect(page.getByRole('tab', { name: tab })).toContainText(
					`${String(expiring)} expiring`,
				);
				await expectWarning(page, width);
				expect(
					await page.evaluate(
						() =>
							document.documentElement.scrollWidth <=
							document.documentElement.clientWidth,
					),
					`no horizontal scroll on ${tab} at ${String(width)}px`,
				).toBe(true);
				await expectAccessible(page, `${tab} ${String(width)}px`);
			}
		}
	} finally {
		for (const token of made) {
			await page.request.delete(token, { headers });
			await page.request.delete(`${token}/purge`, { headers });
		}
	}
});
