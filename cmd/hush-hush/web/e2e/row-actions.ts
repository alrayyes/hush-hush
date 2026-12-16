import { expect, type Locator, type Page } from '@playwright/test';

// A row's or card's Copy sealed button (alrayyes/hush-hush#1408). Pressing it
// fetches the value and records one read. The page needs the clipboard-read
// and clipboard-write permissions.
export const copySealedButton = (row: Locator) =>
	row.getByRole('button', { name: /^Copy sealed value of/ });

// Presses Copy sealed on the row and returns the base64 ciphertext it copied.
export async function copySealed(page: Page, row: Locator): Promise<string> {
	await copySealedButton(row).click();
	await expect(
		row.getByRole('button', { name: /^Copied sealed value of/ }),
	).toBeVisible();

	return page.evaluate(() => navigator.clipboard.readText());
}

// Delete lives on the secret's own page. Opens the one the row names and
// presses Delete…, which asks first.
export async function openDelete(page: Page, row: Locator) {
	await row.getByRole('link').first().click();
	await page.getByRole('button', { name: 'Delete…' }).click();
}
