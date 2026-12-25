import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import * as age from 'age-encryption';

// alrayyes/hush-hush#1242: one width for the app pages, a narrower one for the
// prose pages, and the same space under every heading. All of it is layout, so
// it needs a browser.
const APP_PAGES = [
	'/',
	'/consumers',
	'/audit-log',
	'/settings',
	'/secrets/layout_probe',
	'/changelog',
];
const PROSE_PAGES = ['/privacy', '/disclaimer', '/license'];

async function mainBox(page: Page, path: string) {
	await page.goto(path);
	await expect(page.locator('main h1')).toBeVisible();

	return page.locator('main').evaluate((main) => {
		const { x, width } = main.getBoundingClientRect();

		return { x, width };
	});
}

// The space between the heading, or the header row that holds it, and whatever
// is drawn next.
function headingGap(page: Page) {
	return page.locator('main h1').evaluate((heading) => {
		const block = heading.closest('header') ?? heading;
		let next = block.nextElementSibling;
		while (next && next.getBoundingClientRect().height <= 1) {
			next = next.nextElementSibling;
		}
		if (!next) return undefined;

		return Math.round(
			next.getBoundingClientRect().top - block.getBoundingClientRect().bottom,
		);
	});
}

test('every app page has one width and the prose pages share a narrower one', async ({
	page,
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });

	// The scrollbar's gutter is reserved on every page, scrolled or not, so the
	// centre is that of the window less the gutter and no page shifts.
	await page.goto('/');
	await expect(page.locator('html')).toHaveCSS('scrollbar-gutter', 'stable');
	const inside = await page.evaluate(
		() => document.body.getBoundingClientRect().width,
	);
	const centred = (width: number) => ({ x: (inside - width) / 2, width });

	for (const path of APP_PAGES) {
		expect(await mainBox(page, path), path).toEqual(centred(1120));
		expect(await headingGap(page), `under the heading of ${path}`).toBe(24);
	}

	for (const path of PROSE_PAGES) {
		expect(await mainBox(page, path), path).toEqual(centred(720));
		expect(await headingGap(page), `under the heading of ${path}`).toBe(24);
	}

	// Narrower than either width, the spacing holds and both themes pass axe.
	for (const [width, colorScheme] of [
		[390, 'light'],
		[768, 'dark'],
	] as const) {
		await page.setViewportSize({ width, height: 800 });
		await page.emulateMedia({ colorScheme });
		for (const path of [...APP_PAGES, ...PROSE_PAGES]) {
			await mainBox(page, path);
			expect(await headingGap(page), `${path} at ${width}px`).toBe(24);
		}
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
			.analyze();
		expect(results.violations, `at ${width}px`).toEqual([]);
	}
});

test('a list keeps 24px between its table and its pager', async ({
	page,
	context,
}) => {
	const csrfToken =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrfToken };
	const names = Array.from(
		{ length: 21 },
		(_, i) => `layout/pager-${String(i).padStart(2, '0')}`,
	);

	try {
		for (const name of names) {
			const added = await page.request.post('/consumers', {
				headers,
				data: { name },
			});
			expect(added.ok()).toBe(true);
		}
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto('/consumers');
		const table = await page.getByRole('table').boundingBox();
		const summary = await page.getByText(/^Showing /).boundingBox();
		const next = await page.getByRole('link', { name: 'Next' }).boundingBox();
		const tableBottom = (table?.y ?? 0) + (table?.height ?? 0);
		const pagerTop = Math.min(summary?.y ?? 0, next?.y ?? 0);
		expect(Math.round(pagerTop - tableBottom)).toBe(24);
	} finally {
		for (const name of names) {
			const removed = await page.request.delete(
				`/consumers/${encodeURIComponent(name)}`,
				{ headers },
			);
			expect([200, 204, 404]).toContain(removed.status());
		}
	}
});

// The audit log pages with a different pager, which needs the same gap.
test('the audit log keeps 24px between what it lists and its pager', async ({
	page,
	context,
}) => {
	const csrfToken =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrfToken };
	const slug = 'layout_pager_secret';
	const recipient = await age.identityToRecipient(
		await age.generateX25519Identity(),
	);
	const encrypter = new age.Encrypter();
	encrypter.addRecipient(recipient);
	const value = btoa(String.fromCharCode(...(await encrypter.encrypt('x'))));

	try {
		const created = await page.request.post('/objects', {
			headers,
			data: { slug, value },
		});
		expect(created.ok(), await created.text()).toBe(true);
		// Each read is logged, so these push the log past one page.
		await Promise.all(
			Array.from({ length: 26 }, () => page.request.get(`/objects/${slug}`)),
		);
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto('/audit-log');
		const pager = page.getByRole('navigation', { name: 'Audit log pages' });
		await expect(pager).toBeVisible();

		const gap = await pager.evaluate((nav) => {
			const above = nav.previousElementSibling?.getBoundingClientRect().bottom;
			const text = nav.querySelector('p')?.getBoundingClientRect();
			const button = nav.querySelector('button')?.getBoundingClientRect();

			return Math.min(text?.top ?? 0, button?.top ?? 0) - (above ?? 0);
		});
		expect(Math.round(gap)).toBe(24);
	} finally {
		const removed = await page.request.delete(`/objects/${slug}`, { headers });
		expect([200, 204, 404]).toContain(removed.status());
	}
});
