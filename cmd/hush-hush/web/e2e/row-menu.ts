import type { Locator, Page } from '@playwright/test';

// A row's or card's More menu (alrayyes/hush-hush#1244).
export const moreButton = (row: Locator) =>
	row.getByRole('button', { name: /^More actions for / });

// The menu is rendered outside the row it was opened from, so the item is
// looked up on the page.
export async function fromRowMenu(page: Page, row: Locator, item: string) {
	await moreButton(row).click();
	await page.getByRole('menuitem', { name: item }).click();
}
