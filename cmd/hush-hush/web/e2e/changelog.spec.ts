import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// alrayyes/hush-hush#1338: the changelog is one list grouped by day, 20
// releases at a time. It replaces the card per release of #485. /changelog is a public page, so unlike the authenticated
// journey this needs no passkey registration and can run on its own.
const changelog = readFileSync(
	new URL('../../../../CHANGELOG.md', import.meta.url),
	'utf8',
);
const releaseHeadings = [...changelog.matchAll(/^## \[?(\d+\.\d+\.\d+)/gm)].map(
	(m) => m[1],
);
const newest = releaseHeadings[0];

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('the changelog shows 20 releases, newest first, under a date', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/changelog');

	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Changelog');
	const cards = page.getByRole('article');
	await expect(cards).toHaveCount(Math.min(20, releaseHeadings.length));
	await expect(page.getByRole('status')).toHaveText(
		`Showing ${Math.min(20, releaseHeadings.length)} of ${releaseHeadings.length} releases`,
	);

	const first = cards.first();
	await expect(first.getByRole('heading', { level: 3 })).toHaveText(
		`v${newest}`,
	);
	await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();

	// Every entry carries its category as a word, never colour alone.
	const badges = first.getByTestId('entry-badge');
	expect(await badges.count()).toBeGreaterThan(0);
	for (const word of await badges.allTextContents()) {
		expect(word).toMatch(/^[A-Z ]+$/);
	}
});

test('a release copies its image tag and links its release page', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/changelog');

	const first = page.getByRole('article').first();
	const copy = first.getByRole('button', {
		name: `Copy image tag for ${newest}`,
	});
	await expect(copy).toHaveAttribute(
		'title',
		`ghcr.io/alrayyes/hush-hush:${newest}`,
	);

	const release = first.getByRole('link', {
		name: `v${newest}, release page on GitHub`,
	});
	await expect(release).toHaveAttribute(
		'href',
		`https://github.com/alrayyes/Hush-Hush/releases/tag/v${newest}`,
	);

	for (const control of [copy, release]) {
		const box = await control.boundingBox();
		expect(box?.width).toBeGreaterThanOrEqual(44);
		expect(box?.height).toBeGreaterThanOrEqual(44);
	}

	// The tag, with no v prefix, is what lands on the clipboard.
	await copy.click();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
		`ghcr.io/alrayyes/hush-hush:${newest}`,
	);
	await expect(
		first.getByRole('button', { name: `Copied image tag for ${newest}` }),
	).toBeVisible();
});

// The 320px no-scroll check for /changelog is viewport.spec.ts's. What is
// left here is axe at the narrowest width, which viewport.spec.ts scans only
// at the default one.
test('the changelog has no a11y violations at 320px', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 720 });
	await page.goto('/changelog');
	await expect(page.getByRole('article').first()).toBeVisible();

	const results = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
		.analyze();
	expect(results.violations).toEqual([]);
});

// alrayyes/hush-hush#1258: on a phone neither the issue links nor the release
// link take a row each, and opened dependency updates still pass axe.
test('at 390px links stay inline and dependency updates open', async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/changelog');

	// A flex row gives a long sentence the whole line and pushes its issue link
	// onto the next one, so the entry has to flow as text.
	// Every release, since the newest one may hold nothing but folded bumps.
	const linked = page
		.getByRole('article')
		.getByRole('listitem')
		.filter({ has: page.getByRole('link', { name: /^#\d+$/ }) });
	await expect(linked.first()).toHaveCSS('display', 'list-item');

	// A release train ages its last dependency bump off the first 20 releases,
	// so page back until one shows rather than rely on today's data.
	const summary = page.getByText(/^Dependency updates/).first();
	const older = page.getByRole('button', { name: /^Show \d+ older$/ });
	// At most 20 pages back, so a changelog with no bump fails here and not by timeout.
	for (let pages = 0; pages < 20; pages++) {
		if ((await summary.count()) > 0 || (await older.count()) === 0) break;
		await older.click();
	}
	await expect(summary).toBeVisible();
	expect((await summary.boundingBox())?.height).toBeGreaterThanOrEqual(36);
	await summary.click();

	for (const colorScheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme });
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
			.analyze();
		expect(results.violations).toEqual([]);
	}
});
