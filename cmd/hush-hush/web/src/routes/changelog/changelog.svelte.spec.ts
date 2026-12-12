import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Changelog from './+page.svelte';

const changelog = [
	'## [2.0.0](x) (2026-02-01)',
	'### Bug Fixes',
	'* keep the filters',
	'* bump golang',
	'* bump jsdom',
	'## [1.0.0](x) (2026-01-01)',
	'### Bug Fixes',
	'* bump oven/bun',
].join('\n');
const data = {
	environment: undefined,
	version: '2.0.0',
	healthy: true,
	authenticated: false,
	changelog,
};

// alrayyes/hush-hush#1258
test('dependency bumps are folded under one entry per release', async () => {
	const screen = await render(Changelog, { data });

	const mixed = screen.getByRole('article').first();
	await expect.element(mixed.getByText('keep the filters')).toBeVisible();
	await expect.element(mixed.getByText('bump golang')).not.toBeVisible();

	await mixed.getByText('Dependency updates (2)').click();

	await expect.element(mixed.getByText('bump golang')).toBeVisible();
	await expect.element(mixed.getByText('bump jsdom')).toBeVisible();
});

test('a release with nothing but bumps says so in one line', async () => {
	const screen = await render(Changelog, { data });

	const only = screen.getByRole('article').nth(1);
	await expect
		.element(only.getByText('Dependency updates only (1)'))
		.toBeVisible();
	await expect.element(only.getByText('bump oven/bun')).not.toBeVisible();
});
