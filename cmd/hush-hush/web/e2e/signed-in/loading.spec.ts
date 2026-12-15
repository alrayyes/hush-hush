import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

// The worker would answer some requests before page.route sees them.
test.use({ serviceWorkers: 'block' });

// Holds every call the Secrets page makes, until the test lets them go.
async function holdApi(page: Page, pattern: RegExp) {
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(pattern, async (route) => {
		await held;
		await route.continue();
	});

	return () => release();
}

const violations = async (page: Page) =>
	(
		await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
			.analyze()
	).violations;

for (const theme of ['light', 'dark'] as const) {
	for (const width of [390, 768, 1280]) {
		test(`a slow load shows the header, nav and title at ${width} in ${theme}`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 844 });
			await page.emulateMedia({ colorScheme: theme });
			// A first load records that this browser is signed in.
			await page.goto('/');
			await expect(page.locator('#boot')).toHaveCount(0);

			const release = await holdApi(page, /\/objects(\?|$)/);
			await page.goto('/', { waitUntil: 'commit' });

			const boot = page.locator('#boot');
			await expect(boot.getByText('HUSH-HUSH')).toBeVisible();
			const logo = boot.locator('img[src="/icons/icon.svg"]');
			await expect(logo).toBeVisible();
			await expect(logo).toHaveAttribute('alt', '');
			await expect(boot.locator('.boot-title')).toHaveText('Secrets');
			await expect(boot.locator('.boot-nav')).toContainText('Consumers');
			await expect(
				boot.getByRole('status').filter({ hasText: 'Loading' }),
			).toBeVisible();
			expect(await violations(page)).toEqual([]);

			release();
			await expect(boot).toHaveCount(0);
			await expect(page.getByRole('main')).toHaveCount(1);
		});
	}
}

test("a consumer's secrets load under Consumers and their own title", async ({
	page,
}) => {
	await page.goto('/');
	await expect(page.locator('#boot')).toHaveCount(0);

	const release = await holdApi(page, /\/objects(\?|$)/);
	await page.goto('/?used_by=acme%2Fweb&from=%2Fconsumers', {
		waitUntil: 'commit',
	});

	const boot = page.locator('#boot');
	await expect(boot.locator('.boot-title')).toHaveText('Secrets for acme/web');
	await expect(boot.locator('[aria-current="page"]')).toHaveText('Consumers');

	release();
	await expect(boot).toHaveCount(0);
});

test('a filtered Secrets list still loads as Secrets', async ({ page }) => {
	await page.goto('/');
	await expect(page.locator('#boot')).toHaveCount(0);

	const release = await holdApi(page, /\/objects(\?|$)/);
	await page.goto('/?used_by=acme%2Fweb', { waitUntil: 'commit' });

	const boot = page.locator('#boot');
	await expect(boot.locator('.boot-title')).toHaveText('Secrets');
	await expect(boot.locator('[aria-current="page"]')).toHaveText('Secrets');

	release();
	await expect(boot).toHaveCount(0);
});

test('a navigation over 300 ms shows a progress bar until it ends', async ({
	page,
}) => {
	await page.goto('/settings');
	await expect(
		page.getByRole('heading', { level: 1, name: 'Settings' }),
	).toBeVisible();

	const release = await holdApi(page, /\/objects(\?|$)/);
	await page.getByRole('link', { name: 'Secrets', exact: true }).click();

	const bar = page.getByRole('progressbar', { name: 'Loading page' });
	await expect(bar).toBeVisible();
	expect(await violations(page)).toEqual([]);

	release();
	await expect(bar).toHaveCount(0);
});
