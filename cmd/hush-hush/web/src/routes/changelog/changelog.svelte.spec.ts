import { expect, test, vi } from 'vitest';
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

function manyReleases(count: number): string {
	return Array.from({ length: count }, (_, i) => {
		const n = count - i;

		return `## [1.${n}.0](x) (2026-01-${String(Math.min(n, 28)).padStart(2, '0')})\n### Features\n* **web:** change ${n}`;
	}).join('\n');
}

test('releases sit under their date, newest first, version as the heading', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));
	const screen = await render(Changelog, { data });

	await expect
		.element(screen.getByRole('heading', { level: 2 }).first())
		.toHaveTextContent('Feb 1');
	await expect
		.element(screen.getByRole('heading', { level: 3 }).first())
		.toHaveTextContent('v2.0.0');
	vi.useRealTimers();
});

test('the version links to its GitHub release page', async () => {
	const screen = await render(Changelog, { data });

	await expect
		.element(
			screen.getByRole('link', {
				name: 'v2.0.0, release page on GitHub',
			}),
		)
		.toHaveAttribute(
			'href',
			'https://github.com/alrayyes/Hush-Hush/releases/tag/v2.0.0',
		);
});

test('only the running version is marked Running now', async () => {
	const screen = await render(Changelog, { data });

	await expect(screen.getByText('Running now').elements()).toHaveLength(1);
});

test('the change type is a word of its own', async () => {
	const screen = await render(Changelog, { data });

	await expect.element(screen.getByText('FIX').first()).toBeVisible();
});

test('the copy button names its version', async () => {
	const screen = await render(Changelog, { data });

	await expect
		.element(screen.getByRole('button', { name: 'Copy image tag for 2.0.0' }))
		.toBeVisible();
});

test('the copy button carries the full tag in its title', async () => {
	const screen = await render(Changelog, { data });

	await expect
		.element(screen.getByRole('button', { name: 'Copy image tag for 2.0.0' }))
		.toHaveAttribute('title', 'ghcr.io/alrayyes/hush-hush:2.0.0');
});

test('the scope is hidden on phones and shown from the small breakpoint', async () => {
	const screen = await render(Changelog, {
		data: { ...data, changelog: manyReleases(2) },
	});

	await expect
		.element(screen.getByText('web', { exact: true }).first())
		.toHaveClass('hidden', 'sm:inline');
});

test('the link to all releases is beside the button while more remain', async () => {
	const screen = await render(Changelog, {
		data: { ...data, version: '', changelog: manyReleases(45) },
	});

	await expect
		.element(screen.getByRole('link', { name: 'All releases on GitHub' }))
		.toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Show 20 older' }))
		.toBeVisible();
});

test('20 releases show at first, with the total', async () => {
	const screen = await render(Changelog, {
		data: { ...data, version: '', changelog: manyReleases(45) },
	});

	await expect(screen.getByRole('article').elements()).toHaveLength(20);
	await expect
		.element(screen.getByRole('status'))
		.toHaveTextContent('Showing 20 of 45 releases');
});

test('Show 20 older adds 20, moves focus to the first new release and says so', async () => {
	const screen = await render(Changelog, {
		data: { ...data, version: '', changelog: manyReleases(45) },
	});

	await screen.getByRole('button', { name: 'Show 20 older' }).click();

	await expect(screen.getByRole('article').elements()).toHaveLength(40);
	await expect
		.element(screen.getByRole('heading', { level: 3, name: /v1\.25\.0/ }))
		.toHaveFocus();
	await expect
		.element(screen.getByRole('status'))
		.toHaveTextContent('Showing 40 of 45 releases');
});

test('at the end the button is gone and the GitHub link remains', async () => {
	const screen = await render(Changelog, {
		data: { ...data, version: '', changelog: manyReleases(45) },
	});

	await screen.getByRole('button', { name: 'Show 20 older' }).click();
	await screen.getByRole('button', { name: 'Show 5 older' }).click();

	await expect
		.element(screen.getByRole('button', { name: /older/ }))
		.not.toBeInTheDocument();
	await expect
		.element(screen.getByRole('link', { name: 'All releases on GitHub' }))
		.toHaveAttribute('href', 'https://github.com/alrayyes/Hush-Hush/releases');
});
