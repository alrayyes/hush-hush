import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import * as age from 'age-encryption';

// alrayyes/hush-hush#522: the secrets list shows each secret's tags and filters
// by one. The tags on a card, the pills and their counts, the pressed state and
// a tag with the search box are overview.svelte.spec.ts's. What is left here is
// that the filter is wired to the real list at phone width, with 44px pills and
// an axe scan. The tags are this spec's own, so the other specs' secrets don't
// change the counts, and the three secrets are removed again.
test('a tag pill filters the real list, and the pills are 44px targets', async ({
	page,
	context,
}) => {
	const csrfToken =
		(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
	const headers = { 'X-CSRF-Token': csrfToken };
	const recipient = await age.identityToRecipient(
		await age.generateX25519Identity(),
	);
	const slugs = ['tagged_one', 'tagged_two', 'tagged_three'];

	try {
		for (const [slug, tags] of [
			['tagged_one', ['tagspec-prod', 'tagspec-homelab']],
			['tagged_two', ['tagspec-prod']],
			['tagged_three', ['tagspec-backup']],
		] as const) {
			const encrypter = new age.Encrypter();
			encrypter.addRecipient(recipient);
			const sealed = await encrypter.encrypt(`value of ${slug}`);
			const created = await page.request.post('/objects', {
				headers,
				data: { slug, value: btoa(String.fromCharCode(...sealed)), tags },
			});
			expect(created.ok()).toBe(true);
		}

		const listed = (await (
			await page.request.get('/objects?limit=500')
		).json()) as { id: string }[] | { objects?: { id: string }[] };
		const allSecrets = (Array.isArray(listed) ? listed : (listed.objects ?? []))
			.length;

		// The phone cards page at 20, like the table.
		const onOnePage = Math.min(allSecrets, 20);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/');
		const cardList = page.getByRole('list', { name: 'Secrets' });
		await expect(cardList.getByRole('listitem')).toHaveCount(onOnePage);

		// On a phone the pills open from the Filters button (#1245).
		await page.getByRole('button', { name: /^Filters/ }).click();
		const tagFilter = page.getByRole('group', { name: 'Filter by tag' });
		for (const pill of await tagFilter.getByRole('button').all()) {
			const box = await pill.boundingBox();
			expect(box?.height).toBeGreaterThanOrEqual(44);
		}

		// One real click, to prove the filter is wired to the real list.
		await tagFilter.getByRole('button', { name: 'tagspec-prod (2)' }).click();
		await expect(cardList.getByRole('listitem')).toHaveCount(2);

		// The pills animate their colours when pressed, and axe samples a
		// mid-transition colour as a false contrast failure: let every CSS
		// transition finish before scanning.
		for (const theme of ['light', 'dark']) {
			await page.evaluate(
				(t) => document.documentElement.setAttribute('data-theme', t),
				theme,
			);
			await page.waitForFunction(() => document.getAnimations().length === 0);
			const tagResults = await new AxeBuilder({ page })
				.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
				.analyze();
			expect(tagResults.violations, theme).toEqual([]);

			// alrayyes/hush-hush#1248: axe doesn't check a marker's contrast, so
			// every dot is measured against what it sits on (3:1).
			const ratios = await page.getByTestId('tag-dot').evaluateAll((dots) => {
				const luminance = (colour: string) => {
					const [r = 0, g = 0, b = 0] = (colour.match(/[\d.]+/g) ?? [])
						.slice(0, 3)
						.map((v) => Number(v) / 255)
						.map((v) =>
							v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
						);
					return 0.2126 * r + 0.7152 * g + 0.0722 * b;
				};
				const behind = (el: Element | null): string => {
					if (!el) return 'rgb(255, 255, 255)';
					const colour = getComputedStyle(el).backgroundColor;
					return colour === 'rgba(0, 0, 0, 0)' || colour === 'transparent'
						? behind(el.parentElement)
						: colour;
				};
				return dots
					.filter((dot) => (dot as HTMLElement).offsetParent !== null)
					.map((dot) => {
						const [lo = 0, hi = 0] = [
							luminance(getComputedStyle(dot).backgroundColor),
							luminance(behind(dot.parentElement)),
						].sort((x, y) => x - y);
						return (hi + 0.05) / (lo + 0.05);
					});
			});
			expect(ratios.length, theme).toBeGreaterThan(0);
			expect(Math.min(...ratios), theme).toBeGreaterThanOrEqual(3);
		}

		await tagFilter
			.getByRole('button', { name: `All (${allSecrets})` })
			.click();
		await expect(cardList.getByRole('listitem')).toHaveCount(onOnePage);
	} finally {
		const removed = await Promise.all(
			slugs.map((slug) => page.request.delete(`/objects/${slug}`, { headers })),
		);
		for (const response of removed) {
			// Already gone is fine: a seed that failed leaves nothing to remove.
			expect([200, 204, 404]).toContain(response.status());
		}
	}
});
