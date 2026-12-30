import { beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { AuditLogEntry, ObjectMetadata } from '#lib/api.js';
import { formatRecent } from '#lib/datetime.js';
import '../../../../app.css';
import SecretDetail from './+page.svelte';

const { goto, invalidate } = vi.hoisted(() => ({
	goto: vi.fn(),
	invalidate: vi.fn(),
}));
vi.mock('$app/navigation', () => ({ goto, invalidate }));
const { deleteObject, getObjectValue, patchObject } = vi.hoisted(() => ({
	deleteObject: vi.fn(),
	patchObject: vi.fn(),
	getObjectValue: vi.fn(),
}));
vi.mock('#lib/api.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api.js')>()),
	deleteObject,
	getObjectValue,
	patchObject,
}));

// The page reads its origin from $app/state for the CLI snippet.
vi.mock('$app/state', () => ({
	page: {
		url: new URL('http://localhost:4173/secrets/mattermost_deploy_webhook'),
	},
}));

const KEY =
	'age1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgp8t5jxw';
const layout = {
	// The layout's own fields, which the page's data type includes.
	environment: 'test',
	version: 'v1.2.3',
	healthy: true,
	authenticated: true,
};
const event = (id: number, action: AuditLogEntry['action']): AuditLogEntry => ({
	id,
	object_id: 'mattermost_deploy_webhook',
	action,
	timestamp: '2026-01-01T00:00:00Z',
	ip: '203.0.113.1',
	actor_type: 'session',
	actor_id: 'user-1',
});
const object: ObjectMetadata = {
	id: '10000000-0000-4000-8000-000000000001',
	slug: 'mattermost_deploy_webhook',
	description: 'Posts deploy notices.',
	used_by: ['homelab', 'ci'],
	tags: ['deploy', 'prod'],
	created_at: '2026-01-02T09:12:00Z',
	updated_at: '2026-02-04T10:34:00Z',
	created_by: { type: 'session', id: 'user-1' },
	updated_by: { type: 'token', id: '7e5c3a18' },
};
const found = {
	...layout,
	slug: object.slug,
	notFound: false as const,
	chooseVariant: false as const,
	object,
	variantCount: 1,
	ownerPublicKey: KEY,
	events: [event(3, 'read'), event(2, 'update'), event(1, 'create')],
};

const sealedValue = btoa('sealed-bytes');
const writeText = vi.fn();
beforeEach(async () => {
	await page.viewport(390, 800);
	// The ClipboardItem path is covered in clipboard.spec.ts.
	vi.stubGlobal('ClipboardItem', undefined);
	writeText.mockReset();
	writeText.mockResolvedValue(undefined);
	vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText);
	goto.mockReset();
	invalidate.mockReset();
	deleteObject.mockReset();
	deleteObject.mockResolvedValue(undefined);
	getObjectValue.mockReset();
	getObjectValue.mockResolvedValue(sealedValue);
});

// alrayyes/hush-hush#1243: a title, the details, and the actions.
test('titles the page with the name, larger than its section headings', async () => {
	const screen = await render(SecretDetail, { data: found });

	const size = (level: number) =>
		Number.parseFloat(
			getComputedStyle(screen.getByRole('heading', { level }).first().element())
				.fontSize,
		);
	await expect
		.element(screen.getByRole('heading', { level: 1 }))
		.toHaveTextContent(object.slug);
	expect(size(1)).toBeGreaterThan(size(2));
});

test('shows the description, tags, consumers and both dates', async () => {
	const screen = await render(SecretDetail, { data: found });

	await expect.element(screen.getByText('Posts deploy notices.')).toBeVisible();
	const details = screen.getByRole('group', { name: 'Details' });
	const text = () => details.element().textContent?.replace(/\s+/g, ' ') ?? '';
	await expect.poll(text).toContain('deploy');
	expect(text()).toContain('prod');
	expect(text()).toContain('homelab');
	expect(text()).toContain('ci');
	expect(text()).toContain(
		`Created ${formatRecent('2026-01-02T09:12:00Z', new Date())}, show exact time by admin`,
	);
	expect(text()).toContain(
		`Updated ${formatRecent('2026-02-04T10:34:00Z', new Date())}, show exact time by token:7e5c3a18`,
	);
});

test('Copy name puts the name on the clipboard', async () => {
	const screen = await render(SecretDetail, { data: found });

	await screen.getByRole('button', { name: 'Copy name' }).click();

	await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(object.slug));
});

test('opening the page asks for no sealed value', async () => {
	await render(SecretDetail, { data: found });

	expect(getObjectValue).not.toHaveBeenCalled();
});

test('Copy sealed value fetches the value once, then copies it', async () => {
	const screen = await render(SecretDetail, { data: found });

	await screen.getByRole('button', { name: 'Copy sealed value' }).click();

	await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(sealedValue));
	expect(getObjectValue).toHaveBeenCalledTimes(1);
	expect(getObjectValue).toHaveBeenCalledWith(object.slug, object.id);
	await expect
		.element(screen.getByRole('status'))
		.toHaveTextContent('Copied the sealed value.');
});

test('a failed fetch says it could not copy, never copied', async () => {
	getObjectValue.mockRejectedValue(new Error('offline'));
	const screen = await render(SecretDetail, { data: found });

	await screen.getByRole('button', { name: 'Copy sealed value' }).click();

	await expect
		.element(screen.getByRole('status'))
		.toHaveTextContent('Couldn’t copy.');
	expect(writeText).not.toHaveBeenCalled();
});

test('has no actions menu and no sealed value dialog', async () => {
	const screen = await render(SecretDetail, { data: found });

	await expect
		.element(screen.getByRole('button', { name: 'More actions' }))
		.not.toBeInTheDocument();
});

test('Delete sits in its own section at the bottom, and asks first', async () => {
	const screen = await render(SecretDetail, { data: found });

	await expect
		.element(screen.getByRole('heading', { name: 'Delete this secret' }))
		.toBeVisible();
	await expect
		.element(screen.getByText(/Anything that reads it stops working/))
		.toBeVisible();
	await screen.getByRole('button', { name: 'Delete…' }).click();

	const dialog = screen.getByRole('alertdialog');
	await expect.element(dialog).toBeVisible();
	expect(deleteObject).not.toHaveBeenCalled();
	await dialog.getByRole('button', { name: 'Delete secret' }).click();

	// Replaced, so Back doesn't return to the deleted secret.
	await vi.waitFor(() =>
		expect(goto).toHaveBeenCalledWith('/', { replaceState: true }),
	);
	expect(deleteObject).toHaveBeenCalledWith(object.slug, object.id);
});

test('a rename moves the page to the new name', async () => {
	patchObject.mockResolvedValue(undefined);
	const screen = await render(SecretDetail, { data: found });

	await screen.getByRole('button', { name: 'Edit', exact: true }).click();
	const dialog = screen.getByRole('dialog');
	await dialog.getByLabelText('Name', { exact: true }).fill('renamed');
	await dialog.getByRole('button', { name: /save/i }).click();

	await vi.waitFor(() =>
		expect(goto).toHaveBeenCalledWith(`/secrets/renamed?id=${object.id}`, {
			replace: true,
		}),
	);
});

test('Edit opens the dialog for this secret', async () => {
	const screen = await render(SecretDetail, { data: found });

	await screen.getByRole('button', { name: 'Edit', exact: true }).click();

	await expect
		.element(screen.getByRole('dialog', { name: `Edit ${object.slug}` }))
		.toBeVisible();
});

test('the CLI snippet keeps the private key off the command line', async () => {
	const screen = await render(SecretDetail, { data: found });

	const snippet = screen.getByRole('group', { name: 'Fetch it with the CLI' });
	await expect
		.poll(() => snippet.element().textContent)
		.toContain(
			'hush-hush-cli get mattermost_deploy_webhook --identity-command "pass show hush-hush/identity"',
		);
	expect(snippet.element().textContent).not.toContain('AGE-SECRET-KEY');
	expect(snippet.element().textContent).toContain(
		'HUSH_HUSH_SERVER=http://localhost:4173',
	);
});

test('links each consumer it is sealed for', async () => {
	const screen = await render(SecretDetail, { data: found });

	await expect
		.element(screen.getByRole('link', { name: 'homelab' }))
		.toHaveAttribute('href', '/consumers?q=homelab');
});

test('tables the recent activity in the order the server gave it', async () => {
	await page.viewport(1024, 800);
	const screen = await render(SecretDetail, { data: found });

	const table = screen.getByRole('table', { name: 'Recent activity' });
	for (const name of ['When', 'Action', 'Actor']) {
		await expect
			.element(table.getByRole('columnheader', { name }))
			.toBeVisible();
	}
	const rows = table.getByRole('row');
	await expect.poll(() => rows.elements().length).toBe(4);
	expect(
		rows
			.elements()
			.slice(1)
			.map((row) => row.textContent),
	).toEqual([
		expect.stringContaining('Read'),
		expect.stringContaining('Updated'),
		expect.stringContaining('Created'),
	]);
});

// #1409: below md the activity is a card per entry, with the same pill.
test('recent activity is a card per entry on a phone, in the same order', async () => {
	const screen = await render(SecretDetail, { data: found });

	const cards = screen
		.getByRole('list', { name: 'Recent activity' })
		.getByRole('listitem');
	await expect.poll(() => cards.elements().length).toBe(3);
	const first = cards.first().element();
	expect(first.querySelector('[data-testid=action-pill]')?.textContent).toBe(
		'Read',
	);
	expect(first.textContent).toContain('Actor');
	expect(first.querySelector('time')).not.toBeNull();
});

test('an unknown secret says it was not found instead of rendering empty', async () => {
	const screen = await render(SecretDetail, {
		data: { ...layout, slug: 'does_not_exist', notFound: true as const },
	});

	await expect
		.poll(() => screen.getByRole('alert').element().textContent)
		.toMatch(/not found/i);
});

test('a name with several variants offers the choice, each linked by id', async () => {
	const variant = (id: string, usedBy: string[]): ObjectMetadata => ({
		id,
		slug: 'release_token',
		used_by: usedBy,
		tags: [],
		created_at: '2026-01-01T00:00:00Z',
		updated_at: '2026-01-01T00:00:00Z',
	});
	const screen = await render(SecretDetail, {
		data: {
			...layout,
			slug: 'release_token',
			notFound: false as const,
			chooseVariant: true as const,
			variants: [
				variant('aaaaaaaa-0000-4000-8000-000000000001', ['consumer_a']),
				variant('aaaaaaaa-0000-4000-8000-000000000002', []),
			],
		},
	});

	const list = screen
		.getByRole('region', { name: 'Variants' })
		.getByRole('listitem');
	await expect.poll(() => list.elements().length).toBe(2);
	await expect
		.element(screen.getByRole('link', { name: 'consumer_a' }))
		.toHaveAttribute(
			'href',
			'/secrets/release_token?id=aaaaaaaa-0000-4000-8000-000000000001',
		);
	await expect
		.element(screen.getByRole('link', { name: 'No consumers' }))
		.toHaveAttribute(
			'href',
			'/secrets/release_token?id=aaaaaaaa-0000-4000-8000-000000000002',
		);
});

test('a long consumer list shows two names and opens the rest in a dialog', async () => {
	const names = [
		...Array.from(
			{ length: 97 },
			(_, i) => `consumer_${String(i).padStart(3, '0')}`,
		),
		'dotfiles',
		'dotfiles-claude',
		'dotfiles-work',
	];
	const screen = await render(SecretDetail, {
		data: { ...found, object: { ...object, used_by: names } },
	});

	await screen.getByRole('button', { name: /show all 100 consumers/ }).click();
	const dialog = screen.getByRole('dialog');
	await dialog.getByLabelText('Filter consumers').fill('dotfiles');

	await expect
		.poll(() => dialog.getByRole('status').element().textContent?.trim())
		.toBe('3 of 100 shown');
});

test('each tag has its colour dot', async () => {
	const screen = await render(SecretDetail, { data: found });

	await expect
		.poll(
			() => screen.container.querySelectorAll('[data-testid="tag-dot"]').length,
		)
		.toBe(2);
});

test('Edit starts at the name, with the value put away', async () => {
	const screen = await render(SecretDetail, { data: found });
	await screen.getByRole('button', { name: 'Edit', exact: true }).click();
	const dialog = screen.getByRole('dialog');

	await expect
		.element(dialog.getByLabelText('Name', { exact: true }))
		.toHaveFocus();
	await expect
		.element(dialog.getByLabelText('New value (optional)'))
		.not.toBeVisible();
	await expect
		.element(dialog.getByLabelText('Description'))
		.toBeInstanceOf(HTMLTextAreaElement);
	const fields = [...dialog.element().querySelectorAll('[id^="edit-"]')]
		.map((el) => el.id)
		.filter((id) =>
			[
				'edit-slug',
				'edit-description',
				'edit-tags',
				'edit-used-by',
				'edit-value',
			].includes(id),
		);
	expect(fields).toEqual([
		'edit-slug',
		'edit-description',
		'edit-tags',
		'edit-used-by',
		'edit-value',
	]);

	await dialog.getByText('Replace the value', { exact: false }).click();
	await expect
		.element(dialog.getByLabelText('New value (optional)'))
		.toBeVisible();
});

// alrayyes/hush-hush#1249: what the disclosure holds must not be able to hide.
test('a typed value shows on the closed disclosure, and the readable copy sits outside it', async () => {
	const screen = await render(SecretDetail, {
		data: { ...found, ownerPublicKey: 'age1owner' },
	});
	await screen.getByRole('button', { name: 'Edit', exact: true }).click();
	const dialog = screen.getByRole('dialog');
	const summary = () => document.querySelector('summary')?.textContent ?? '';

	expect(document.querySelector('details #edit-keep-readable-copy')).toBeNull();
	expect(document.querySelector('#edit-keep-readable-copy')).not.toBeNull();
	expect(summary()).not.toContain('will be saved');

	await dialog.getByText('Replace the value', { exact: false }).click();
	await dialog.getByLabelText('New value (optional)').fill('hunter3');

	await expect.poll(summary).toContain('A new value will be saved');
});
