import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

// The server's refusal of a second escrowed identity can't be produced from
// the page, so the three auth calls are stubbed. The passkey ceremony is real,
// against a virtual authenticator.
async function refuseRegistration(
	page: Page,
	passkeyAfter: boolean | 'unknown',
) {
	const client = await page.context().newCDPSession(page);
	await client.send('WebAuthn.enable');
	await client.send('WebAuthn.addVirtualAuthenticator', {
		options: {
			protocol: 'ctap2',
			transport: 'internal',
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
			hasPrf: true,
		},
	});

	let refused = false;

	await page.route('**/auth/status', (route) => {
		if (refused && passkeyAfter === 'unknown') {
			return route.fulfill({ status: 500, json: { error: 'broken' } });
		}

		return route.fulfill({
			json: { bootstrapped: refused && passkeyAfter === true },
		});
	});
	await page.route('**/auth/register/begin', (route) =>
		route.fulfill({
			json: {
				publicKey: {
					challenge: 'Y2hhbGxlbmdl',
					rp: { name: 'hush-hush', id: 'localhost' },
					user: { id: 'dXNlcg', name: 'admin', displayName: 'admin' },
					pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
				},
			},
		}),
	);
	await page.route('**/auth/register/finish', (route) => {
		refused = true;

		return route.fulfill({
			status: 409,
			json: { error: 'account already has a different escrowed identity' },
		});
	});

	await page.goto('/login');
	await page.getByRole('button', { name: 'Create a passkey' }).click();
}

test('A refused registration shows no recovery phrase and offers the login', async ({
	page,
}) => {
	await refuseRegistration(page, true);

	await expect(page.getByRole('alert')).toContainText("wasn't saved");
	await expect(page.getByRole('alert')).toContainText('Settings');
	await expect(
		page.getByRole('button', { name: 'Sign in with a passkey' }),
	).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('A refused registration with no passkey on record points to the README', async ({
	page,
}) => {
	await refuseRegistration(page, false);

	await expect(page.getByRole('alert')).toContainText('README');
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('A refusal never claims there is no passkey when the status is unknown', async ({
	page,
}) => {
	await refuseRegistration(page, 'unknown');

	await expect(page.getByText("wasn't saved")).toBeVisible();
	await expect(page.getByText('README')).toHaveCount(0);
});
