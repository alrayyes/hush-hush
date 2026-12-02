import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import * as age from 'age-encryption';
import { expectTouchTargets } from '../layout-parity';

// alrayyes/hush-hush#1131: a column header sorts its table. Which headers have a
// button and what each asks for are the component specs'; the order itself is
// table-sort.spec.ts's. What the real app proves is that a click and a key reach
// the address, the rows follow, a reload keeps the order, and axe passes.
const seal = async (text: string) => {
	const encrypter = new age.Encrypter();
	encrypter.addRecipient(
		await age.identityToRecipient(await age.generateIdentity()),
	);

	return btoa(String.fromCharCode(...(await encrypter.encrypt(text))));
};

const expectNoViolations = async (page: Page) => {
	for (const theme of ['light', 'dark']) {
		await page.evaluate(
			(t) => document.documentElement.setAttribute('data-theme', t),
			theme,
		);
		await page.waitForFunction(() => document.getAnimations().length === 0);
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
			.analyze();
		expect(results.violations, theme).toEqual([]);
	}
};

test('the consumers table sorts from its headers and keeps the order', async ({
	page,
	context,
}) => {
	const csrf = (await context.cookies()).find((c) => c.name === 'csrf_token');
	const headers = { 'X-CSRF-Token': csrf?.value ?? '' };
	const consumers = ['sortable/alpha', 'sortable/bravo', 'sortable/charlie'];
	// alpha is named by one secret, bravo by three, charlie by two.
	const secrets = [
		['sort_one', consumers],
		['sort_two', [consumers[1], consumers[2]]],
		['sort_three', [consumers[1]]],
	] as const;

	try {
		for (const [slug, usedBy] of secrets) {
			const created = await page.request.post('/objects', {
				headers,
				data: { slug, value: await seal(slug), used_by: usedBy },
			});
			expect(created.ok()).toBe(true);
		}

		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/consumers?q=sortable%2F');
		const header = (name: string) =>
			page.getByRole('columnheader', { name, exact: true });
		const names = page.getByRole('row').locator('td:first-child');

		await header('Secrets').getByRole('button').click();
		await expect(page).toHaveURL(/[?&]sort=secrets$/);
		await expect(names).toHaveText([consumers[0], consumers[2], consumers[1]]);

		await header('Secrets').getByRole('button').click();
		await expect(page).toHaveURL(/[?&]sort=secrets&order=desc$/);
		await page.reload();
		await expect(header('Secrets')).toHaveAttribute('aria-sort', 'descending');
		await expect(names).toHaveText([consumers[1], consumers[2], consumers[0]]);

		const byName = header('Consumer').getByRole('button');
		await header('Secrets').getByRole('button').focus();
		await page.keyboard.press('Shift+Tab');
		await expect(byName).toBeFocused();
		await expect(byName).toHaveCSS('outline-style', 'solid');
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/[?&]sort=consumer$/);
		await expect(header('Consumer')).toHaveAttribute('aria-sort', 'ascending');
		await expect(names).toHaveText(consumers);
		await expectTouchTargets([byName]);
		await expectNoViolations(page);
	} finally {
		for (const [slug] of secrets) {
			const removed = await page.request.delete(`/objects/${slug}`, {
				headers,
			});
			expect([200, 204, 404]).toContain(removed.status());
		}
		for (const name of consumers) {
			const removed = await page.request.delete(
				`/consumers/${encodeURIComponent(name)}`,
				{ headers },
			);
			expect([200, 204, 404, 409]).toContain(removed.status());
		}
	}
});

test('the Secrets table sorts from its headers and keeps the filter', async ({
	page,
	context,
}) => {
	const csrf = (await context.cookies()).find((c) => c.name === 'csrf_token');
	const headers = { 'X-CSRF-Token': csrf?.value ?? '' };
	const slugs = ['sorted_alpha', 'sorted_bravo'];
	const consumer = 'sortable/secrets';

	try {
		for (const slug of slugs) {
			const created = await page.request.post('/objects', {
				headers,
				data: { slug, value: await seal(slug), used_by: [consumer] },
			});
			expect(created.ok()).toBe(true);
		}

		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/?used_by=sortable%2Fsecrets');
		const id = page.getByRole('columnheader', { name: 'Id', exact: true });
		const ids = page.locator('tbody tr td:first-child > span[title]');

		await id.getByRole('button').click();
		await expect(page).toHaveURL(/\?used_by=sortable%2Fsecrets&sort=id$/);
		await id.getByRole('button').press('Enter');
		await expect(page).toHaveURL(/&sort=id&order=desc$/);
		await page.reload();
		await expect(id).toHaveAttribute('aria-sort', 'descending');
		await expect(ids).toHaveText(['sorted_bravo', 'sorted_alpha']);
		await expectNoViolations(page);
	} finally {
		for (const slug of slugs) {
			const removed = await page.request.delete(`/objects/${slug}`, {
				headers,
			});
			expect([200, 204, 404]).toContain(removed.status());
		}
		const removed = await page.request.delete(
			`/consumers/${encodeURIComponent(consumer)}`,
			{ headers },
		);
		expect([200, 204, 404, 409]).toContain(removed.status());
	}
});

test('a Settings table sorts from its headers and stays on its tab', async ({
	page,
	context,
}) => {
	const csrf = (await context.cookies()).find((c) => c.name === 'csrf_token');
	const headers = { 'X-CSRF-Token': csrf?.value ?? '' };
	const ids: string[] = [];

	try {
		// Digits sort ahead of letters and zzz behind the rest, so these two are the
		// ends of the list whatever other journeys have left in it.
		for (const description of ['000 sortable', 'zzz sortable']) {
			const created = await page.request.post('/tokens', {
				headers,
				data: { description, ttl_seconds: 86_400 },
			});
			expect(created.ok(), await created.text()).toBe(true);
			ids.push(((await created.json()) as { id: string }).id);
		}

		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/settings?tab=tokens');
		const header = page.getByRole('columnheader', {
			name: 'Description',
			exact: true,
		});
		const first = page
			.getByRole('tabpanel')
			.locator('tbody tr td:first-child')
			.first();

		await header.getByRole('button').click();
		await expect(page).toHaveURL(/\?tab=tokens&token_sort=description$/);
		await expect(first).toHaveText('000 sortable');
		await header.getByRole('button').press('Enter');
		await expect(page).toHaveURL(/&token_sort=description&token_order=desc$/);
		await page.reload();
		await expect(header).toHaveAttribute('aria-sort', 'descending');
		await expect(first).toHaveText('zzz sortable');
		await expectTouchTargets([header.getByRole('button')]);
		await expectNoViolations(page);

		// The widest the table gets: every header with its icon.
		await page.setViewportSize({ width: 768, height: 900 });
		for (const tab of ['passkeys', 'tokens', 'consumer-tokens']) {
			await page.goto(`/settings?tab=${tab}`);
			await expect(
				page.getByRole('tabpanel').locator('thead').first(),
			).toBeVisible();
			expect(
				await page.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						document.documentElement.clientWidth,
				),
				`no horizontal scroll on ${tab}`,
			).toBe(true);
		}
	} finally {
		for (const id of ids) {
			const revoked = await page.request.delete(`/tokens/${id}`, { headers });
			expect([200, 204, 404]).toContain(revoked.status());
		}
	}
});
