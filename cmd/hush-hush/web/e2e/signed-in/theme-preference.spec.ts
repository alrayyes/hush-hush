import { expect, test } from '@playwright/test';

// alrayyes/hush-hush#1335: the owner's theme is kept on the server. Which
// theme to adopt and when to save is layout.svelte.spec.ts's. What only the
// real stack proves is that the PUT passes the session and CSRF checks, the
// server keeps the value, and a browser with nothing in localStorage gets it
// back after sign-in.
test('a theme chosen once is still there after localStorage is cleared', async ({
	page,
}) => {
	await page.goto('/');
	const theme = () =>
		page.evaluate(() => document.documentElement.getAttribute('data-theme'));
	const start = await theme();
	const other = start === 'dark' ? 'light' : 'dark';

	const saved = page.waitForResponse(
		(res) =>
			res.url().endsWith('/preferences') && res.request().method() === 'PUT',
	);
	await page
		.getByRole('button', { name: /switch to (dark|light) mode/i })
		.first()
		.click();
	expect((await saved).status()).toBe(200);
	expect(await theme()).toBe(other);

	await page.evaluate(() => localStorage.removeItem('theme'));
	await page.emulateMedia({ colorScheme: start === 'dark' ? 'dark' : 'light' });
	await page.reload();

	await expect.poll(theme).toBe(other);

	// Put the owner's theme back so later specs start where this one did.
	const restored = page.waitForResponse(
		(res) =>
			res.url().endsWith('/preferences') && res.request().method() === 'PUT',
	);
	await page
		.getByRole('button', { name: /switch to (dark|light) mode/i })
		.first()
		.click();
	expect((await restored).status()).toBe(200);
});
