import { expect, test } from '@playwright/test';

// A signed-in visitor opening /login has nothing to do there. Only the real
// session cookie and the real redirect can show that, so it's a browser test.
test('a signed-in visitor opening the sign-in page goes straight on', async ({
	page,
}) => {
	await page.goto('/login');

	await page.waitForURL('/');
	await expect(
		page.getByRole('button', { name: 'Sign in with a passkey' }),
	).toHaveCount(0);
});
