import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import * as age from 'age-encryption';
import { expectSecretsFit } from '../layout-parity';

// The long-value fixture: names, descriptions and tags long enough to push the
// table past its page (alrayyes/hush-hush#1235).
const slugs = [
	'fit_nightly_offsite_backup_bucket_access_key_identifier',
	'fit_release_pipeline_read_only_artifact_download_token',
];

test('long secrets fit as cards below 1024px and as a table from there', async ({
	page,
	context,
}) => {
	const csrf = (await context.cookies()).find((c) => c.name === 'csrf_token');
	const headers = { 'X-CSRF-Token': csrf?.value ?? '' };
	const encrypter = new age.Encrypter();
	encrypter.addRecipient(
		await age.identityToRecipient(await age.generateX25519Identity()),
	);
	const value = Buffer.from(await encrypter.encrypt('v')).toString('base64');

	try {
		for (const slug of slugs) {
			const created = await page.request.post('/objects', {
				headers,
				data: {
					slug,
					value,
					description:
						'Deploy token for the web application, read-only on releases and on the artefact store. Rotate it every ninety days and tell the on-call person first.',
					tags: ['continuous-integration-delivery', 'production'],
					used_by: ['acme/a-consumer-with-a-rather-long-repository-name'],
				},
			});
			expect(created.ok(), await created.text()).toBe(true);
		}

		await expectSecretsFit(page, slugs);

		for (const colorScheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme });
			for (const width of [390, 768, 1280]) {
				await page.setViewportSize({ width, height: 900 });
				await page.goto('/');
				await expect(page.getByLabel('Filter secrets')).toBeVisible();
				const results = await new AxeBuilder({ page })
					.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
					.analyze();
				expect(results.violations).toEqual([]);
			}
		}
	} finally {
		for (const slug of slugs) {
			await page.request.delete(`/objects/${slug}`, { headers });
		}
	}
});
