import AxeBuilder from '@axe-core/playwright';
import {
	type Browser,
	type BrowserContext,
	expect,
	type Locator,
	test,
} from '@playwright/test';
import * as age from 'age-encryption';

// alrayyes/hush-hush#1301, #1305: a table's row buttons are 44px for a finger
// (#1241), and 32 to 36px for a mouse on a wide screen.
const TABS = [
	['Passkeys', '/settings'],
	['Bearer tokens', '/settings?tab=tokens'],
	['Consumer tokens', '/settings?tab=consumer-tokens'],
] as const;

const touchScreen = async (
	browser: Browser,
	context: BrowserContext,
	baseURL: string | undefined,
) =>
	browser.newContext({
		baseURL,
		storageState: await context.storageState(),
		viewport: { width: 1280, height: 900 },
		hasTouch: true,
		isMobile: true,
	});

// Buttons animate their size after a resize.
const expectHeights = (
	buttons: Locator,
	min: number,
	max: number,
	where: string,
) =>
	expect(async () => {
		const heights = await buttons.evaluateAll((all) =>
			all.map((b) => Math.round(b.getBoundingClientRect().height)),
		);
		expect(Math.min(...heights), where).toBeGreaterThanOrEqual(min);
		expect(Math.max(...heights), where).toBeLessThanOrEqual(max);
	}).toPass({ timeout: 2000 });

const overflow = () =>
	document.documentElement.scrollWidth - document.documentElement.clientWidth;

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
	const touch = await touchScreen(browser, context, baseURL);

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
						name: /^(Rename|Delete|Delete permanently|Extend (?!expiring).*|More actions for .*)$/,
					});
				await expect(buttons.first(), where).toBeVisible();

				await expectHeights(buttons, min, max, where);
				expect(await on.evaluate(overflow), where).toBeLessThanOrEqual(0);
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

test('the Secrets and Consumers row buttons are sized the same way', async ({
	page,
	context,
	browser,
	baseURL,
}) => {
	const csrf =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrf };
	const recipient = await age.identityToRecipient(
		await age.generateX25519Identity(),
	);
	const encrypter = new age.Encrypter();
	encrypter.addRecipient(recipient);
	const sealed = await encrypter.encrypt('row buttons');
	const touch = await touchScreen(browser, context, baseURL);

	try {
		for (const [path, data] of [
			[
				'/objects',
				{
					slug: 'row_buttons',
					value: btoa(String.fromCharCode(...sealed)),
					used_by: ['row-buttons-a', 'row-buttons-b', 'row-buttons-c'],
				},
			],
			['/consumers', { name: 'row-buttons', public_key: recipient }],
		] as const) {
			const created = await page.request.post(path, { headers, data });
			expect(created.ok(), await created.text()).toBe(true);
		}

		const finger = await touch.newPage();
		// Below these widths each list is cards instead of a table.
		const lists = [
			{ url: '/', widths: [1024, 1280] },
			{ url: '/consumers', widths: [768, 1024, 1280] },
		];
		const inputs = [
			{ name: 'mouse', on: page, min: 32, max: 36 },
			{ name: 'touch', on: finger, min: 44, max: Infinity },
		];

		for (const { url, widths } of lists) {
			for (const { name, on, min, max } of inputs) {
				for (const width of widths) {
					const where = `${url}, ${name} ${String(width)}px`;
					await on.setViewportSize({ width, height: 900 });
					await on.goto(url);
					const buttons = on.locator(
						'main table tbody button, main table tbody a[data-slot=button]',
					);
					await expect(buttons.first(), where).toBeVisible();
					await expectHeights(buttons, min, max, where);
					expect(await on.evaluate(overflow), where).toBeLessThanOrEqual(0);
				}

				for (const theme of ['light', 'dark']) {
					await on.evaluate(
						(t) => document.documentElement.setAttribute('data-theme', t),
						theme,
					);
					await on.waitForFunction(() => document.getAnimations().length === 0);
					const results = await new AxeBuilder({ page: on })
						.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
						.analyze();
					expect(results.violations, `${url} ${name} ${theme}`).toEqual([]);
				}
			}
		}
	} finally {
		await touch.close();
		await page.request.delete('/objects/row_buttons', { headers });
		await page.request.delete('/consumers/row-buttons', { headers });
	}
});
