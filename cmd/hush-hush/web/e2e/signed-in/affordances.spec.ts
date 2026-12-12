import { expect, type Locator, test } from '@playwright/test';
import * as age from 'age-encryption';
import { fromRowMenu } from '../row-menu.js';

// alrayyes/hush-hush#1233, #1234, #1240: what the eye needs to tell where it
// is and what it can click. Computed styles only a real browser has.

const borderWidths = (locator: Locator) =>
	locator.evaluate((el) => {
		const s = getComputedStyle(el);
		return [
			s.borderTopWidth,
			s.borderRightWidth,
			s.borderBottomWidth,
			s.borderLeftWidth,
		];
	});

test('the current page has an underline and nothing else', async ({ page }) => {
	await page.goto('/consumers');
	const current = page.locator('header nav a[aria-current=page]');

	expect(await borderWidths(current)).toEqual(['0px', '0px', '2px', '0px']);
	for (const other of await page
		.locator('header nav a:not([aria-current])')
		.all()) {
		await expect(other).toHaveCSS('border-bottom-color', 'rgba(0, 0, 0, 0)');
	}
});

test('buttons and tabs look clickable', async ({ page }) => {
	await page.goto('/settings');
	const idle = page.getByRole('tab', { name: 'Bearer tokens' });
	await expect(idle).toHaveCSS('cursor', 'pointer');
	await expect(page.getByRole('button', { name: 'Log out' }).first()).toHaveCSS(
		'cursor',
		'pointer',
	);

	const underline = () =>
		idle.evaluate((el) => getComputedStyle(el).borderBottomColor);
	const atRest = await underline();
	await idle.hover();
	await expect.poll(underline).not.toBe(atRest);

	await idle.evaluate(() => {
		const off = document.body.appendChild(document.createElement('button'));
		off.id = 'disabled-probe';
		off.disabled = true;
	});
	await expect(page.locator('#disabled-probe')).toHaveCSS('cursor', 'default');
});

test('selects, sort headers and checkboxes are visible and react to hover', async ({
	page,
}) => {
	await page.goto('/');
	const sort = page.getByRole('columnheader').getByRole('button').first();
	await expect(sort).toHaveCSS('text-decoration-line', 'none');
	await sort.hover();
	await expect(sort).toHaveCSS('text-decoration-line', 'underline');

	await page.getByText('Filters', { exact: false }).first().click();
	const edge = (locator: Locator) =>
		locator.evaluate((el) => getComputedStyle(el).borderTopColor);
	expect(await edge(page.getByLabel('Created by'))).toBe(
		await edge(page.getByLabel('Created since')),
	);

	await page.getByRole('button', { name: 'New secret' }).click();
	const box = page.getByLabel('Keep a readable copy for yourself');
	const atRest = await edge(box);
	await box.hover();
	await expect.poll(() => edge(box)).not.toBe(atRest);
});

for (const theme of ['light', 'dark']) {
	test(`dialog dividers use the border colour in ${theme} mode`, async ({
		page,
		context,
	}) => {
		const csrf =
			(await context.cookies()).find((c) => c.name === 'csrf_token')?.value ??
			'';
		const headers = { 'X-CSRF-Token': csrf };
		const encrypter = new age.Encrypter();
		encrypter.addRecipient(
			await age.identityToRecipient(await age.generateIdentity()),
		);
		const sealed = await encrypter.encrypt('divider');
		const created = await page.request.post('/objects', {
			headers,
			data: {
				slug: `divider_${theme}`,
				value: btoa(String.fromCharCode(...sealed)),
			},
		});
		expect(created.ok(), await created.text()).toBe(true);

		try {
			await page.goto('/');
			await page.evaluate(
				(t) => document.documentElement.setAttribute('data-theme', t),
				theme,
			);
			const expected = await page.evaluate(() => {
				const probe = document.body.appendChild(document.createElement('div'));
				probe.style.color = 'var(--color-border)';
				const colour = getComputedStyle(probe).color;
				probe.remove();
				return colour;
			});

			for (const action of ['Edit', 'Delete']) {
				const row = page.getByRole('row', { name: `divider_${theme}` });
				if (action === 'Delete') {
					await fromRowMenu(page, row, 'Delete…');
				} else {
					await row.getByRole('button', { name: action, exact: true }).click();
				}
				const dialog = page.locator(
					'[data-slot$=dialog-content], [role=dialog], [role=alertdialog]',
				);
				const dividers = dialog.locator(
					'[data-slot$=dialog-footer], [data-slot=dialog-header].border-b',
				);
				await expect(dividers.first()).toBeVisible();
				for (const divider of await dividers.all()) {
					const colours = await divider.evaluate((el) => {
						const s = getComputedStyle(el);
						return [
							[s.borderTopWidth, s.borderTopColor],
							[s.borderBottomWidth, s.borderBottomColor],
						]
							.filter(([width]) => width !== '0px')
							.map(([, colour]) => colour);
					});
					for (const colour of colours) expect(colour).toBe(expected);
				}
				if (action === 'Delete') {
					// The tint alone can't get much stronger and stay readable, so
					// a hovered destructive button gets an edge too.
					const confirm = dialog.getByRole('button', { name: 'Delete' });
					const edge = () =>
						confirm.evaluate((el) => getComputedStyle(el).borderTopColor);
					const atRest = await edge();
					await confirm.hover();
					await expect.poll(edge).not.toBe(atRest);
				}
				await page.keyboard.press('Escape');
				await expect(dividers.first()).toBeHidden();
			}
		} finally {
			await page.request.delete(`/objects/divider_${theme}`, { headers });
		}
	});
}
