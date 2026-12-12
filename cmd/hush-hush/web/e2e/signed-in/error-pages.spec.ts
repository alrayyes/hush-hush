import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { fromRowMenu } from '../row-menu.js';

// The worker would answer some requests before page.route sees them.
test.use({ serviceWorkers: 'block' });

// What each error page says and links to is error.svelte.spec.ts's. What is
// left is that the real app reaches them inside the signed-in shell: a path no
// route matches, and a failing load (the secrets list aborted), with no
// internals in the page source. A request that gets no answer is its own page
// with a retry (#1236), and a real 500 still shows its status.
test('a path no route matches and a failed load reach the error page in the signed-in shell', async ({
	page,
}) => {
	// #790: a path no route matches shows the 404 page inside the signed-in
	// shell, and a load that fails shows the 500 page with no internals.
	await page.goto('/no/such/page');
	// What the page says besides its heading, and where it links, is
	// error.svelte.spec.ts's; here it has to be the page an unmatched path
	// reaches, inside the signed-in shell.
	await expect(
		page.getByRole('heading', { level: 1, name: 'Page not found' }),
	).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
	// The signed-in variant follows the root layout's session, which the
	// component test stubs.
	await expect(page.getByRole('link', { name: 'Open secrets' })).toBeVisible();
	const notFoundResults = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
		.analyze();
	expect(notFoundResults.violations).toEqual([]);

	await page.route('**/objects?*', (route) => route.fulfill({ status: 500 }));
	await page.goto('/');
	await expect(page.getByText('500', { exact: true })).toBeVisible();
	await expect(
		page.getByRole('heading', { level: 1, name: 'Something went wrong' }),
	).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
	expect(await page.content()).not.toMatch(
		/\bat \S+\.(js|ts|svelte)|node_modules/,
	);
	const failedResults = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
		.analyze();
	expect(failedResults.violations).toEqual([]);
	await page.unroute('**/objects?*');
	await page.goto('/');
	await expect(page.getByRole('button', { name: 'New secret' })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
	test(`a dropped connection offers Try again, on the page and in the View dialog (${theme})`, async ({
		page,
	}) => {
		await page.emulateMedia({ colorScheme: theme });
		const axe = async () =>
			(
				await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
					.analyze()
			).violations;
		const unreachable = page.getByRole('heading', {
			level: 1,
			name: 'Couldn’t reach hush-hush',
		});

		await page.route('**/objects?*', (route) => route.abort());
		await page.goto('/');
		await expect(unreachable).toBeVisible();
		await expect(page.getByText('500', { exact: true })).toHaveCount(0);
		expect(await axe()).toEqual([]);

		await page.unroute('**/objects?*');
		await page.getByRole('button', { name: 'Try again' }).click();
		await expect(
			page.getByRole('button', { name: 'New secret' }),
		).toBeVisible();
		await expect(unreachable).toHaveCount(0);

		// The journey's database may be empty by now, so the dialog gets a row
		// of its own.
		await page.route('**/objects?*', (route) =>
			route.fulfill({
				json: [
					{
						id: '00000000-0000-4000-8000-000000000001',
						slug: 'offline_demo',
						used_by: [],
						tags: [],
						created_at: '2026-01-01T00:00:00Z',
						updated_at: '2026-01-01T00:00:00Z',
					},
				],
			}),
		);
		await page.route('**/objects/offline_demo**', (route) => route.abort());
		await page.reload();
		await fromRowMenu(page, page.locator('main'), 'View sealed value');
		const dialog = page.getByRole('dialog');
		await expect(
			dialog.getByText('Couldn’t load the sealed value.'),
		).toBeVisible();
		await expect(
			dialog.getByRole('button', { name: 'Try again' }),
		).toBeVisible();
		expect(await axe()).toEqual([]);
	});
}

// The server unreachable from the first request: the session check must not
// take the root layout down with it.
test('a first load with the API unreachable reaches the same page', async ({
	page,
}) => {
	await page.route('**/auth/status', (route) => route.abort());
	await page.goto('/');
	await expect(
		page.getByRole('heading', { level: 1, name: 'Couldn’t reach hush-hush' }),
	).toBeVisible();
	await page.unroute('**/auth/status');
	await page.getByRole('button', { name: 'Try again' }).click();
	await expect(page.getByRole('button', { name: 'New secret' })).toBeVisible();
});
