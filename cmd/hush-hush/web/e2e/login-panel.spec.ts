import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

// Why a browser: a component test loads no Tailwind, so the button's height
// and the page's overflow only exist here. The status call is stubbed so
// both states can be reached without touching the server's account.
async function openLogin(
	page: Page,
	bootstrapped: boolean,
	width: number,
	colorScheme: 'light' | 'dark',
) {
	await page.emulateMedia({ colorScheme });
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
	for (const [width, colorScheme] of [320, 390, 768, 1280].flatMap(
		(w) =>
			[
				[w, 'light'],
				[w, 'dark'],
			] as const,
	)) {
		test(`the ${state} panel fits at ${width}px in ${colorScheme}, with a 44px full-width button`, async ({
			page,
		}) => {
			await openLogin(page, bootstrapped, width, colorScheme);

			const box = await page
				.getByRole('button', { name: button })
				.boundingBox();
			expect(box?.height).toBeGreaterThanOrEqual(44);

			const inner = await page
				.locator('[data-slot="card-content"]')
				.evaluate((el) => {
					const s = getComputedStyle(el);
					return (
						el.clientWidth -
						Number.parseFloat(s.paddingLeft) -
						Number.parseFloat(s.paddingRight)
					);
				});
			expect(box?.width).toBeGreaterThanOrEqual(inner - 1);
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
