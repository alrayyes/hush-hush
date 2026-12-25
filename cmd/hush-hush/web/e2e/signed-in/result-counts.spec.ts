import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import * as age from 'age-encryption';
import { expectTouchTargets } from '../layout-parity';

// alrayyes/hush-hush#1246: every list says how many it holds above itself, on
// one page or not, and a filter comes off in one press. The wording and each
// chip are the component specs'; this is the real server's totals, the layout
// and axe.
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

const count = (page: Page, noun: RegExp) =>
	page.getByRole('status').filter({ hasText: noun });

test('each list shows its count, and Clear all takes every filter off', async ({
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
		String.fromCharCode(...(await encrypter.encrypt('count'))),
	);
	const slugs = ['count_probe_a', 'count_probe_b'];

	try {
		for (const slug of slugs) {
			const created = await page.request.post('/objects', {
				headers,
				data: { slug, value, used_by: ['counts/consumer'] },
			});
			expect(created.ok(), await created.text()).toBe(true);
		}

		for (const width of [390, 768, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			const at = `${String(width)}px`;

			await page.goto('/?used_by=counts%2Fconsumer');
			const secrets = count(page, /secrets?$/);
			await expect(secrets).toHaveText(/^2 of \d+ secrets$/);
			const search = page.getByRole('searchbox', { name: 'Filter secrets' });
			await search.fill('count_probe_a');
			await expect(secrets).toHaveText(/^1 of \d+ secrets?$/);
			const clearText = page.getByRole('button', {
				name: 'Clear filter',
				exact: true,
			});
			const clearAll = page.getByRole('button', {
				name: 'Clear all',
				exact: true,
			});
			// A mouse on a wider screen gets compact controls (#1241).
			if (width === 390) await expectTouchTargets([clearText, clearAll]);
			await scan(page, `secrets ${at}`);
			await clearAll.click();
			await expect(page).toHaveURL(/\/$/);
			await expect(search).toHaveValue('');
			await expect(secrets).toHaveText(/^\d+ secrets$/);

			await page.goto('/consumers');
			const consumers = count(page, /consumers?$/);
			await expect(consumers).toHaveText(/^\d+ consumers?$/);
			const name = page.getByLabel('Filter by name');
			await name.fill('counts/');
			await name.press('Enter');
			await expect(consumers).toHaveText(/^1 of \d+ consumers?$/);
			await scan(page, `consumers ${at}`);
			await page
				.getByRole('button', { name: 'Clear filter', exact: true })
				.click();
			await expect(page).toHaveURL(/\/consumers$/);
			await expect(consumers).toHaveText(/^\d+ consumers?$/);

			await page.goto('/audit-log?size=20');
			const entries = count(page, /entr(y|ies)$/);
			await expect(entries).toHaveText(/^\d+ entries$/);
			await page.getByLabel('From').fill('2999-01-01T00:00');
			await expect(entries).toHaveText('0 matching entries');
			await scan(page, `audit log ${at}`);
			await page
				.getByRole('button', { name: 'Clear all', exact: true })
				.click();
			await expect(entries).toHaveText(/^\d+ entries$/);

			await page.goto('/settings?consumer=counts%2Fconsumer');
			const tokens = count(page, /consumer tokens?$/);
			await expect(tokens).toHaveText(/^0 of \d+ consumer tokens?$/);
			await scan(page, `settings ${at}`);
			await page
				.getByRole('button', { name: 'Clear all', exact: true })
				.click();
			await expect(tokens).toHaveText(/^\d+ consumer tokens?$/);
		}
	} finally {
		for (const slug of slugs) {
			await page.request.delete(`/objects/${slug}`, { headers });
		}
	}
});
