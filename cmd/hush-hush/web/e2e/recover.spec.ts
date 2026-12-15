import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import {
	generateEscrowedIdentity,
	generateRecoveryPhrase,
	wrapIdentityWithRecoveryPhrase,
} from '../src/lib/identity';

// Why a browser: a component test has no Tailwind and no WebAuthn. Whether the
// twelve boxes fit at 320px, whether the buttons are 44px, and whether a real
// authenticator can make the new passkey only exist here. The server's three
// recovery calls are stubbed, since the real ones need the owner's phrase and
// would replace the passkey every later spec signs in with. What the server
// does with them is the Go handler tests' job.
async function stubRecovery(page: Page, phrase: string) {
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

	const identity = (await generateEscrowedIdentity()).identity;
	const wrapped = await wrapIdentityWithRecoveryPhrase(identity, phrase);
	const sent: string[] = [];

	await page.route('**/auth/status', (route) =>
		route.fulfill({ json: { bootstrapped: true } }),
	);
	await page.route('**/auth/recover/begin', (route) => {
		sent.push('begin');

		return route.fulfill({
			json: {
				id: 'aWQ',
				challenge: 'Y2hhbGxlbmdl',
				expires_at: '2099-01-01T00:00:00Z',
			},
		});
	});
	await page.route('**/auth/recover/prove', (route) => {
		sent.push('prove');

		return route.fulfill({
			json: {
				ceremony_id: 'ceremony',
				recovery_wrapped_identity: wrapped,
				options: {
					publicKey: {
						challenge: 'Y2hhbGxlbmdl',
						rp: { name: 'hush-hush', id: 'localhost' },
						user: { id: 'dXNlcg', name: 'admin', displayName: 'admin' },
						pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
					},
				},
			},
		});
	});
	await page.route('**/auth/recover/complete', (route) => {
		sent.push('complete');

		return route.fulfill({ status: 204 });
	});

	return sent;
}

// A mouse on a wide screen gets 36px buttons, phones keep 44px (#1241).
for (const width of [320, 390, 768, 1280]) {
	const minButton = width < 640 ? 44 : 36;
	for (const colorScheme of ['light', 'dark'] as const) {
		test(`the recovery phrase sign-in fits at ${width}px in ${colorScheme}, commits only on the last button and passes axe`, async ({
			page,
		}) => {
			const phrase = generateRecoveryPhrase();
			const sent = await stubRecovery(page, phrase);
			await page.emulateMedia({ colorScheme });
			await page.setViewportSize({ width, height: 900 });

			await page.goto('/login');
			await page.getByText("Can't sign in?").click();
			await page
				.getByRole('link', { name: 'Use your recovery phrase' })
				.click();
			await page.waitForURL('**/login/recover');

			const fits = () =>
				page.evaluate(
					() =>
						document.documentElement.scrollWidth <=
						document.documentElement.clientWidth,
				);

			// The words step: a paste into the first box fills all twelve.
			await page.getByLabel('Word 1', { exact: true }).fill(phrase);
			await expect(page.getByLabel('Word 12', { exact: true })).not.toHaveValue(
				'',
			);
			const next = page.getByRole('button', { name: 'Continue' });
			expect((await next.boundingBox())?.height).toBeGreaterThanOrEqual(
				minButton,
			);
			expect(await fits()).toBe(true);
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			await next.click();

			// The passkey step: nothing has changed for the owner yet.
			await page.getByRole('button', { name: 'Create a new passkey' }).click();
			await expect(
				page.getByRole('button', { name: 'Finish and sign in' }),
			).toBeDisabled();
			expect(sent).toEqual(['begin', 'prove']);
			expect(await fits()).toBe(true);
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

			await page.getByLabel("I've saved this phrase somewhere safe").check();
			const finish = page.getByRole('button', { name: 'Finish and sign in' });
			expect((await finish.boundingBox())?.height).toBeGreaterThanOrEqual(
				minButton,
			);
			await finish.click();

			await expect.poll(() => sent).toEqual(['begin', 'prove', 'complete']);
		});
	}
}
