import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

// Why a browser: a component test loads no Tailwind, so the button's height
// and the page's overflow only exist here. The status call is stubbed so
// both states can be reached without touching the server's account.
async function openLogin(page: Page, bootstrapped: boolean, width: number) {
	await page.setViewportSize({ width, height: 800 });
	await page.route('**/auth/status', (route) =>
		route.fulfill({ json: { bootstrapped } }),
	);
	await page.goto('/login');
}

for (const [state, bootstrapped, button] of [
	['sign in', true, 'Sign in with a passkey'],
	['first run', false, 'Create a passkey'],
] as const) {
	for (const width of [320, 390, 768, 1280]) {
		test(`the ${state} panel fits at ${width}px, with a 44px full-width button`, async ({
			page,
		}) => {
			await openLogin(page, bootstrapped, width);

			const box = await page
				.getByRole('button', { name: button })
				.boundingBox();
			expect(box?.height).toBeGreaterThanOrEqual(44);

			const card = await page.getByRole('heading', { level: 1 }).boundingBox();
			expect(box?.width).toBeGreaterThan((card?.width ?? 0) - 1);
			expect(
				await page.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						document.documentElement.clientWidth,
				),
			).toBe(true);
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		});
	}
}
