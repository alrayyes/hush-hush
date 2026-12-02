import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// alrayyes/Hush-Hush#896: the Settings lists page on their own, 10 at a time,
// each with its page in the address. Twelve more bearer tokens and consumer
// tokens push both past a page; the passkeys stay on one. The rows and pager
// text of each list, a list's page taken from its own parameter, the links
// keeping the other list's position, a page past the end, the consumer filter
// and the phone cards are settings.svelte.spec.ts's. What these real clicks, the
// scroll and the reload prove is that the address really carries both positions.
const LONG_CONSUMER = 'scaffolding/scaffold-typescript-cli';

test('the Settings lists page on their own and the address carries both positions', async ({
	page,
	context,
	playwright,
	baseURL,
}) => {
	const csrfToken =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrfToken };

	try {
		const long = await page.request.post('/consumer-tokens', {
			headers,
			data: {
				consumer: LONG_CONSUMER,
				description: 'pager consumer 00',
				ttl_seconds: 86_400,
			},
		});
		const { id: longID, value: longValue } = (await long.json()) as {
			id: string;
			value: string;
		};
		// Used once, so Last used holds its widest value, a date and a time.
		const caller = await playwright.request.newContext({
			baseURL,
			// No session cookie, or the session answers and the token goes unused.
			storageState: { cookies: [], origins: [] },
			extraHTTPHeaders: {
				Authorization: `Bearer ${longValue}`,
			},
		});
		// Nothing is bound to it, so the object is a 404, and the token still counts
		// as used.
		expect((await caller.get('/objects/nothing-here')).status()).toBe(404);
		await caller.dispose();

		const rest = await Promise.all(
			Array.from({ length: 12 }, (_, i) => {
				const n = String(i).padStart(2, '0');
				const requests = [
					page.request.post('/tokens', {
						headers,
						data: { description: `pager bearer ${n}`, ttl_seconds: 86_400 },
					}),
				];

				// The long name above is consumer token 00.
				if (i > 0) {
					requests.push(
						page.request.post('/consumer-tokens', {
							headers,
							data: {
								consumer: `pager-consumer-${n}`,
								description: `pager consumer ${n}`,
								ttl_seconds: 86_400,
							},
						}),
					);
				}

				return requests;
			}).flat(),
		);
		const seeded = [long, ...rest];
		const { id: bearerID, value: bearerValue } = (await rest[0].json()) as {
			id: string;
			value: string;
		};
		// One bearer token used too, for the same widest Last used in that list.
		const bearer = await playwright.request.newContext({
			baseURL,
			storageState: { cookies: [], origins: [] },
			extraHTTPHeaders: {
				Authorization: `Bearer ${bearerValue}`,
			},
		});
		expect((await bearer.get('/objects/nothing-here')).status()).toBe(404);
		await bearer.dispose();

		for (const created of seeded) {
			expect(created.ok(), await created.text()).toBe(true);
		}

		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto('/settings');
		const bearerPager = page.getByRole('navigation', {
			name: 'Bearer tokens pages',
		});
		const consumerPager = page.getByRole('navigation', {
			name: 'Consumer tokens pages',
		});
		await bearerPager.getByRole('link', { name: 'Page 2' }).click();
		await expect(page).toHaveURL(/[?&]token_page=2(&|$)/);
		await consumerPager.getByRole('link', { name: 'Next' }).click();
		await expect(page).toHaveURL(/token_page=2/);
		await expect(page).toHaveURL(/consumer_token_page=2/);

		// The consumer pager is below the fold, so clicking it scrolled the page.
		// Paging it doesn't jump back to the top.
		expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

		// Both positions survive a reload.
		await page.reload();
		await expect(bearerPager).toContainText('Showing 11');
		await expect(consumerPager).toContainText('Showing 11');

		// alrayyes/hush-hush#1132 and #1150: the tables show from 768px, and none
		// of the widths from there up may scroll the page sideways with the
		// longest real consumer name and a used token of each kind in view. Dates
		// stay whole at every width; the name and Last used may wrap below 1280px.
		// A list is oldest first and ties on the second are broken by a random
		// ID, so ask the API which page each of the two used tokens is on.
		const pageOf = async (path: string, id: string) => {
			const all = (await (
				await page.request.get(`${path}?limit=500`)
			).json()) as { id: string }[];
			const index = all.findIndex((t) => t.id === id);
			expect(index, `${id} in ${path}`).toBeGreaterThanOrEqual(0);

			return Math.floor(index / 10) + 1;
		};
		const used = `/settings?token_page=${await pageOf('/tokens', bearerID)}&consumer_token_page=${await pageOf('/consumer-tokens', longID)}`;

		for (const width of [768, 900, 1024, 1280]) {
			await page.setViewportSize({ width, height: 900 });
			await page.goto(used);
			// The rows arrive after the page, and an empty page always fits.
			const name = page.getByRole('cell', { name: LONG_CONSUMER, exact: true });
			await expect(name).toBeVisible();
			const bearerUsed = page
				.getByRole('row')
				.filter({
					has: page.getByRole('cell', {
						name: 'pager bearer 00',
						exact: true,
					}),
				})
				.locator('td[data-label="Last used"] time');
			await expect(bearerUsed).toBeVisible();
			expect(
				await page.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						document.documentElement.clientWidth,
				),
				`no horizontal scroll at ${String(width)}px`,
			).toBe(true);

			if (width === 1280) {
				const lines = (el: Element) => {
					const range = document.createRange();
					range.selectNodeContents(el);

					return new Set(
						[...range.getClientRects()].map((r) => Math.round(r.top)),
					).size;
				};
				const row = page.getByRole('row').filter({ has: name });
				await expect(
					row.locator('td[data-label="Last used"] time'),
				).toBeVisible();
				expect(await name.evaluate(lines), 'consumer name').toBe(1);
				expect(
					await row.locator('td[data-label="Last used"] time').evaluate(lines),
					'last used',
				).toBe(1);
			}
		}

		// The paged state, in both themes.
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
	} finally {
		// Leave the lists as they were, for whatever runs next.
		for (const [path, list] of [
			['/tokens', 'tokens'],
			['/consumer-tokens', 'consumer-tokens'],
		] as const) {
			const ids = (
				(await (await page.request.get(`${path}?limit=500`)).json()) as {
					id: string;
					description: string;
				}[]
			)
				.filter((t) => /^pager (bearer|consumer) \d\d$/.test(t.description))
				.map((t) => t.id);
			for (const id of ids) {
				await page.request.delete(`/${list}/${id}`, { headers });
				await page.request.delete(`/${list}/${id}/purge`, { headers });
			}
		}
	}
});
