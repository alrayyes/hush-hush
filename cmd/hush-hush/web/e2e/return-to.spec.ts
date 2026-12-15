import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// No lower layer can prove this: the redirect out of (app)/+layout.ts, the
// stored destination and the sign-in panel only meet in a real browser on the
// real server. The return trip after the passkey prompt is the end of
// journey.spec.ts, which owns the one passkey the server accepts.
test('a signed-out visit to Settings is told where sign-in leads', async ({
	page,
}) => {
	// A fresh server has no account yet, and the message is for sign-in.
	await page.route('**/auth/status', (route) =>
		route.fulfill({ json: { bootstrapped: true } }),
	);
	await page.goto('/settings');
	await page.waitForURL('/login');

	await expect(
		page.getByText('Sign in to continue to Settings.'),
	).toBeVisible();
	expect(
		await page.evaluate(() => sessionStorage.getItem('hush-hush:return-to')),
	).toBe('/settings');
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
