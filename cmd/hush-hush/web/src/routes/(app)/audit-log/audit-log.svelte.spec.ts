import { beforeEach, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { ApiError, type AuditLogEntry } from '#lib/api.js';
import AuditLog from './+page.svelte';

// The page reads the address through $app/state and navigates through
// $app/navigation, and fetches through #lib/api.js. All three are stood in
// for, so a test holds a fetch open and settles it when it chooses.
const stub = vi.hoisted(() => ({
	queryAuditLog: vi.fn(),
	afterNavigate: vi.fn(),
	replaceState: vi.fn(),
	total: undefined as number | undefined,
	url: new URL('http://localhost/audit-log'),
}));

vi.mock('$app/navigation', () => ({
	afterNavigate: stub.afterNavigate,
	replaceState: stub.replaceState,
}));
vi.mock('$app/state', () => ({
	page: {
		get url() {
			return stub.url;
		},
		state: {},
	},
}));
vi.mock('#lib/api.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api.js')>()),
	queryAuditLog: stub.queryAuditLog,
	// The page reads a page with its total; a test answers with the rows and,
	// when it cares, sets the total.
	queryAuditLogPage: async (query: unknown) => {
		const entries = await stub.queryAuditLog(query);
		return { entries, total: stub.total ?? entries.length };
	},
}));

const entry = (id: number, objectId: string): AuditLogEntry => ({
	id,
	object_id: objectId,
	action: 'read',
	timestamp: '2026-01-01T00:00:00Z',
	ip: '203.0.113.1',
});
const newestFirst = [entry(3, 'newest_a'), entry(2, 'newest_b')];
const oldestFirst = [entry(2, 'oldest_a'), entry(3, 'oldest_b')];

const data = {
	// The layout's own fields, which the page's data type includes.
	environment: 'test',
	version: 'v1.2.3',
	healthy: true,
	authenticated: true,
	entries: newestFirst,
	hasMore: false,
	size: 25,
	order: 'desc' as const,
	sort: undefined,
	filterOptions: { object_ids: [], actors: [], callers: [] },
	total: 2,
};

// A fetch the test settles by hand.
function held<T>() {
	let resolve: (value: T) => void = () => {};
	let reject: (reason: unknown) => void = () => {};
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});

	return { promise, resolve, reject };
}

beforeEach(() => {
	stub.queryAuditLog.mockReset();
	stub.total = undefined;
	stub.afterNavigate.mockReset();
	stub.replaceState.mockReset();
	stub.url = new URL('http://localhost/audit-log');
});

const orderButton = (screen: Awaited<ReturnType<typeof render>>) =>
	screen
		.getByRole('columnheader', { name: 'Timestamp' })
		.getByRole('button', { name: /Timestamp/ });

// alrayyes/Hush-Hush#922: two changes made before the first fetch resolves
// show the second one's results, even when the first arrives last.
test('the newer order change wins when the older fetch arrives last', async () => {
	const toOldest = held<AuditLogEntry[]>();
	const backToNewest = held<AuditLogEntry[]>();
	stub.queryAuditLog
		.mockReturnValueOnce(toOldest.promise)
		.mockReturnValueOnce(backToNewest.promise);

	// Time is the test's: a late response the page applies after a timer or a
	// frame would otherwise land after the assertion and pass it.
	vi.useFakeTimers({ toFake: ['setTimeout', 'requestAnimationFrame'] });
	let screen: Awaited<ReturnType<typeof render>>;
	try {
		screen = await render(AuditLog, { data });
		await orderButton(screen).click();
		await orderButton(screen).click();
		backToNewest.resolve(newestFirst);
		await vi.advanceTimersByTimeAsync(1000);
		toOldest.resolve(oldestFirst);
		await vi.advanceTimersByTimeAsync(1000);

		expect(screen.getByRole('cell', { name: 'oldest_a' }).query()).toBeNull();
	} finally {
		vi.useRealTimers();
	}

	await expect
		.element(screen.getByRole('columnheader', { name: 'Timestamp' }))
		.toHaveAttribute('aria-sort', 'descending');
	await expect
		.element(screen.getByRole('cell', { name: 'newest_a' }))
		.toBeInTheDocument();
});

// alrayyes/Hush-Hush#921: a change whose fetch fails puts the controls back
// and leaves the table alone, so the controls and the table
// still describe one query.
test('a failed order change puts the controls back and keeps the table', async () => {
	stub.queryAuditLog.mockRejectedValueOnce(new Error('network'));
	const screen = await render(AuditLog, { data });

	await orderButton(screen).click();

	await expect.element(screen.getByRole('alert')).toBeVisible();
	await expect
		.element(screen.getByRole('columnheader', { name: 'Timestamp' }))
		.toHaveAttribute('aria-sort', 'descending');
	await expect
		.element(screen.getByRole('cell', { name: 'newest_a' }))
		.toBeInTheDocument();
	await expect
		.element(screen.getByRole('table'))
		.toHaveAttribute('aria-busy', 'false');
});

test('the change that follows a failed one goes through and clears the alert', async () => {
	stub.queryAuditLog
		.mockRejectedValueOnce(new Error('network'))
		.mockResolvedValueOnce(oldestFirst);
	const screen = await render(AuditLog, { data });

	await orderButton(screen).click();
	await expect.element(screen.getByRole('alert')).toBeVisible();
	await orderButton(screen).click();

	await expect
		.element(screen.getByRole('columnheader', { name: 'Timestamp' }))
		.toHaveAttribute('aria-sort', 'ascending');
	await expect
		.element(screen.getByRole('cell', { name: 'oldest_a' }))
		.toBeInTheDocument();
	await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
});

test('a failed filter change puts the filter back too', async () => {
	stub.queryAuditLog.mockRejectedValueOnce(new Error('network'));
	const screen = await render(AuditLog, { data });
	const from = screen.getByLabelText('From');

	await from.fill('2026-01-01T00:00');

	await expect.element(screen.getByRole('alert')).toBeVisible();
	await expect.element(from).toHaveValue('');
});

test('a failure puts the controls back to what the table last showed, not to the start', async () => {
	stub.queryAuditLog
		.mockResolvedValueOnce(oldestFirst)
		.mockRejectedValueOnce(new Error('network'));
	const screen = await render(AuditLog, { data });

	await orderButton(screen).click();
	await expect
		.element(screen.getByRole('columnheader', { name: 'Timestamp' }))
		.toHaveAttribute('aria-sort', 'ascending');
	await orderButton(screen).click();

	await expect.element(screen.getByRole('alert')).toBeVisible();
	await expect
		.element(screen.getByRole('columnheader', { name: 'Timestamp' }))
		.toHaveAttribute('aria-sort', 'ascending');
});

test("the server's own message is what the alert says", async () => {
	stub.queryAuditLog.mockRejectedValueOnce(
		new ApiError(500, 'the audit log is unavailable'),
	);
	const screen = await render(AuditLog, { data });

	await orderButton(screen).click();

	const alert = screen.getByRole('alert');
	await expect
		.poll(() => alert.element().textContent)
		.toContain('the audit log is unavailable');
});

// alrayyes/Hush-Hush#897: rows per page. The selector shows once another page
// exists, so these entries say there is one.
const morePages = { ...data, hasMore: true };
const sizeSelect = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('combobox', { name: 'Rows per page' });

test('the audit log offers 25, 50 and 100 rows per page', async () => {
	const screen = await render(AuditLog, { data: morePages });

	await sizeSelect(screen).click();

	const options = screen.getByRole('listbox').getByRole('option');
	await expect
		.poll(() => options.elements().map((option) => option.textContent?.trim()))
		.toEqual(['25', '50', '100']);
});

test('picking a size asks for one row more than it, and puts it in the address', async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: morePages });

	await sizeSelect(screen).click();
	await screen.getByRole('option', { name: '50', exact: true }).click();

	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ limit: 51 }),
		),
	);
	const [url] = stub.replaceState.mock.calls[0] ?? [];
	expect((url as URL).searchParams.get('size')).toBe('50');
});

test('picking the default size takes the size out of the address', async () => {
	stub.url = new URL('http://localhost/audit-log?size=50');
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, {
		data: { ...morePages, size: 50 },
	});

	await sizeSelect(screen).click();
	await screen.getByRole('option', { name: '25', exact: true }).click();

	await vi.waitFor(() => expect(stub.replaceState).toHaveBeenCalled());
	const [url] = stub.replaceState.mock.calls[0] ?? [];
	expect((url as URL).searchParams.has('size')).toBe(false);
});

// The size is the address's: following the nav link to /audit-log, which has
// no ?size=, goes back to the default.
test('following a link to another size reloads at that size', async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	await render(AuditLog, { data: { ...morePages, size: 50 } });
	const onNavigate = stub.afterNavigate.mock.calls[0]?.[0];

	onNavigate({ to: { url: new URL('http://localhost/audit-log') } });

	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ limit: 26 }),
		),
	);
});

test('following a link to the size it already has changes nothing', async () => {
	// Time is the test's, so a reload deferred by a timer or a frame is seen.
	vi.useFakeTimers({ toFake: ['setTimeout', 'requestAnimationFrame'] });
	try {
		await render(AuditLog, { data: morePages });
		const onNavigate = stub.afterNavigate.mock.calls[0]?.[0];

		onNavigate({ to: { url: new URL('http://localhost/audit-log') } });
		await vi.advanceTimersByTimeAsync(1000);

		expect(stub.queryAuditLog).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

// alrayyes/hush-hush#323: the object and actor filters are menus of what the
// log holds. Picking one shows its chip and fetches with it; removing the chip
// or picking the empty choice fetches without.
const filterData = {
	...data,
	filterOptions: {
		object_ids: ['mattermost_deploy_webhook', 'other_secret'],
		actors: [
			{ value: 'admin', label: 'admin' },
			{ value: 'a1b2c3d4e5f6a7b8', label: 'token:a1b2c3d4e5f6a7b8' },
		],
		callers: [],
	},
};
const chip = (screen: Awaited<ReturnType<typeof render>>, text: string) =>
	screen.getByRole('listitem').filter({ hasText: text });
// #1409: Object, Actor and Caller are type-or-pick fields: free text, with the
// known values offered as suggestions.
const actorMenu = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('combobox', { name: 'Actor', exact: true });
const objectMenu = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('combobox', { name: 'Object id', exact: true });
const callerMenu = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('combobox', { name: 'Caller', exact: true });
const enter = async (field: ReturnType<typeof actorMenu>, text: string) => {
	await field.fill(text);
	await userEvent.keyboard('{Enter}');
};
const suggestions = (id: string) =>
	[...(document.getElementById(id) as HTMLDataListElement).options].map(
		(o) => o.label || o.value,
	);

test('the Actor field suggests the actors the server listed, and nothing else', async () => {
	await render(AuditLog, { data: filterData });

	expect(suggestions('audit-actors')).toEqual(
		filterData.filterOptions.actors.map((a) => a.label),
	);
});

test('the Object field suggests the objects the server listed', async () => {
	await render(AuditLog, { data: filterData });

	expect(suggestions('audit-objects')).toEqual([
		'mattermost_deploy_webhook',
		'other_secret',
	]);
});

test('an object the list does not suggest can still be typed', async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: filterData });

	await enter(objectMenu(screen), 'something_else');

	await expect.element(chip(screen, 'object: something_else')).toBeVisible();
	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ object_id: 'something_else' }),
		),
	);
});

test('a caller can be typed', async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: filterData });

	await enter(callerMenu(screen), 'ci-runner');

	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ caller: 'ci-runner' }),
		),
	);
});

const actionMenu = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('combobox', { name: 'Action', exact: true });

// alrayyes/hush-hush#1410: the log can be cut to one action, or to everything
// except reads, which is the question an operator asks most.
test('the Action menu offers Any action, every action and everything except reads', async () => {
	const screen = await render(AuditLog, { data: filterData });

	await actionMenu(screen).click();

	const options = screen
		.getByRole('listbox', { name: 'Action' })
		.getByRole('option');
	await expect
		.poll(() => options.elements().map((o) => o.textContent?.trim()))
		.toEqual([
			'Any action',
			'Everything except reads',
			'create',
			'read',
			'update',
			'delete',
			'token_create',
			'token_rotate',
			'token_extend',
			'token_revoke',
			'token_purge',
			'recovery_used',
			'recovery_phrase_replaced',
		]);
});

test('picking an action shows its chip and fetches with that action', async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: filterData });

	await actionMenu(screen).click();
	await screen.getByRole('option', { name: 'delete', exact: true }).click();

	await expect.element(chip(screen, 'action: delete')).toBeVisible();
	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ action: ['delete'] }),
		),
	);
});

test('everything except reads fetches with not_action read, and not with action', async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: filterData });

	await actionMenu(screen).click();
	await screen.getByRole('option', { name: 'Everything except reads' }).click();

	await expect
		.element(chip(screen, 'action: everything except reads'))
		.toBeVisible();
	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ not_action: ['read'] }),
		),
	);
});

test("the action chip's button removes it and fetches without an action", async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: filterData });

	await actionMenu(screen).click();
	await screen.getByRole('option', { name: 'delete', exact: true }).click();
	await expect.element(chip(screen, 'action: delete')).toBeVisible();
	stub.queryAuditLog.mockClear();

	await screen.getByRole('button', { name: 'Remove action filter' }).click();

	await expect.poll(() => chip(screen, 'action:').query()).toBeNull();
	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.not.objectContaining({ action: ['delete'] }),
		),
	);
});

test('picking an actor shows its chip and fetches with that actor', async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: filterData });

	await enter(actorMenu(screen), 'admin');

	await expect.element(chip(screen, 'actor: admin')).toBeVisible();
	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ actor: 'admin' }),
		),
	);
});

test('the chip names a token actor by its label, and fetches with its id', async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: filterData });

	await enter(actorMenu(screen), filterData.filterOptions.actors[1].value);

	await expect
		.element(chip(screen, 'actor: token:a1b2c3d4e5f6a7b8'))
		.toBeVisible();
	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ actor: 'a1b2c3d4e5f6a7b8' }),
		),
	);
});

test('clearing the Actor field afterwards takes the chip away and fetches without an actor', async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: filterData });
	await enter(actorMenu(screen), 'admin');
	await expect.element(chip(screen, 'actor: admin')).toBeVisible();

	await enter(actorMenu(screen), '');

	await expect.poll(() => chip(screen, 'actor:').query()).toBeNull();
	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
			expect.not.objectContaining({ actor: 'admin' }),
		),
	);
});

test('picking an object shows its chip, and the chip removes it and fetches without', async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: filterData });

	await enter(objectMenu(screen), 'mattermost_deploy_webhook');
	await expect
		.element(chip(screen, 'object: mattermost_deploy_webhook'))
		.toBeVisible();
	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ object_id: 'mattermost_deploy_webhook' }),
		),
	);

	await screen.getByRole('button', { name: 'Remove object filter' }).click();

	await expect.poll(() => chip(screen, 'object:').query()).toBeNull();
	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
			expect.not.objectContaining({ object_id: 'mattermost_deploy_webhook' }),
		),
	);
});

test("the actor chip's button removes it and fetches without an actor", async () => {
	stub.queryAuditLog.mockResolvedValue(newestFirst);
	const screen = await render(AuditLog, { data: filterData });
	await enter(actorMenu(screen), 'admin');
	await expect.element(chip(screen, 'actor: admin')).toBeVisible();

	await screen.getByRole('button', { name: 'Remove actor filter' }).click();

	await expect.poll(() => chip(screen, 'actor:').query()).toBeNull();
	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
			expect.not.objectContaining({ actor: 'admin' }),
		),
	);
});

// alrayyes/Hush-Hush#895, #753: Newer and Older step through the log with the
// last entry shown as the cursor. Which button goes which way is
// audit-paging's; these pin that the buttons are wired to it and to the fetch.
const pagerNav = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('navigation', { name: 'Audit log pages' });
const newerButton = (screen: Awaited<ReturnType<typeof render>>) =>
	pagerNav(screen).getByRole('button', { name: 'Newer' });
const olderButton = (screen: Awaited<ReturnType<typeof render>>) =>
	pagerNav(screen).getByRole('button', { name: 'Older' });

test('a log that fits one page has no pager to step with', async () => {
	const screen = await render(AuditLog, { data });

	await expect.element(screen.getByRole('table')).toBeVisible();
	expect(pagerNav(screen).query()).toBeNull();
});

test('newest first, Older reads onward before the last entry and Newer comes back', async () => {
	stub.queryAuditLog.mockResolvedValueOnce([entry(1, 'older_a')]);
	const screen = await render(AuditLog, { data: morePages });
	await expect.element(newerButton(screen)).toBeDisabled();
	await expect.element(olderButton(screen)).toBeEnabled();

	await olderButton(screen).click();

	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
			expect.objectContaining({ order: 'desc', cursor: 2, limit: 26 }),
		),
	);
	await expect
		.element(screen.getByRole('cell', { name: 'older_a' }))
		.toBeInTheDocument();
	await expect.element(newerButton(screen)).toBeEnabled();
	await expect.element(olderButton(screen)).toBeDisabled();

	stub.queryAuditLog.mockResolvedValueOnce(newestFirst);
	await newerButton(screen).click();

	await expect
		.element(screen.getByRole('cell', { name: 'newest_a' }))
		.toBeInTheDocument();
	// Back on the first page, with nothing older to read, the pager is gone.
	expect(stub.queryAuditLog.mock.lastCall?.[0]).toHaveProperty(
		'cursor',
		undefined,
	);
	await expect.poll(() => pagerNav(screen).query()).toBeNull();
});

test('oldest first, Newer reads onward after the last entry and Older has nowhere to go', async () => {
	stub.queryAuditLog.mockResolvedValueOnce([...oldestFirst, entry(4, 'x')]);
	const screen = await render(AuditLog, { data: { ...morePages, size: 2 } });
	await orderButton(screen).click();
	await expect
		.element(screen.getByRole('cell', { name: 'oldest_a' }))
		.toBeInTheDocument();
	await expect.element(newerButton(screen)).toBeEnabled();
	await expect.element(olderButton(screen)).toBeDisabled();

	stub.queryAuditLog.mockResolvedValueOnce([entry(9, 'newer_a')]);
	await newerButton(screen).click();

	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
			expect.objectContaining({ order: 'asc', cursor: 3 }),
		),
	);
	await expect
		.element(screen.getByRole('cell', { name: 'newer_a' }))
		.toBeInTheDocument();
});

// alrayyes/hush-hush#483: below md the log is one card per event, in the
// table's order, with the action as a labelled pill.
const actions: AuditLogEntry['action'][] = [
	'create',
	'read',
	'update',
	'delete',
];
const everyAction = {
	...data,
	entries: actions.map((action, i) => ({
		...entry(actions.length - i, 'mattermost_deploy_webhook'),
		action,
		actor_type: 'session' as const,
		actor_id: 'user-1',
	})),
};
const eventCards = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('list', { name: 'Audit events' }).getByRole('listitem');

test('a card per event, in order, naming the object, the actor and the time', async () => {
	const screen = await render(AuditLog, { data: everyAction });

	await expect.poll(() => eventCards(screen).elements().length).toBe(4);
	const first = eventCards(screen).first();
	await expect
		.poll(() => first.element().textContent)
		.toContain('mattermost_deploy_webhook');
	expect(first.element().textContent).toContain('admin');
	expect(first.element().querySelector('time')).not.toBeNull();
	expect(
		eventCards(screen)
			.elements()
			.map(
				(card) => card.querySelector('[data-testid=action-pill]')?.textContent,
			),
	).toEqual(['Created', 'Read', 'Updated', 'Deleted']);
});

test('every action is a word on the pill, never only a colour', async () => {
	const screen = await render(AuditLog, { data: everyAction });

	const pills = eventCards(screen).getByTestId('action-pill');
	await expect.poll(() => pills.elements().length).toBe(4);
	for (const pill of pills.elements()) {
		expect(pill.textContent?.trim()).toMatch(
			/^(Created|Read|Updated|Deleted)$/,
		);
	}
});

test('the table shows the same pill, not the raw value', async () => {
	const screen = await render(AuditLog, { data: everyAction });

	const cells = screen
		.getByRole('table')
		.getByRole('cell')
		.filter({ hasText: 'Created' });
	await expect.element(cells.first()).toBeInTheDocument();
	expect(
		screen
			.getByRole('table')
			.getByTestId('action-pill')
			.elements()
			.map((p) => p.textContent?.trim()),
	).toEqual(['Created', 'Read', 'Updated', 'Deleted']);
});

test('the header counts the entries on the current result', async () => {
	stub.total = 4;
	const screen = await render(AuditLog, { data: { ...everyAction, total: 4 } });

	await expect
		.element(screen.getByRole('status').first())
		.toHaveTextContent('4 entries');
});

// alrayyes/hush-hush#1259: the page holds only what a reader acts on. Querying
// the log from a shell is the README's.
test('the page has no curl command and no button to copy one', async () => {
	const screen = await render(AuditLog, { data });

	await expect.element(screen.getByRole('table')).toBeInTheDocument();
	expect(screen.container.textContent).not.toContain('curl');
	await expect
		.element(screen.getByRole('button', { name: 'Copy command' }))
		.not.toBeInTheDocument();
});

// alrayyes/hush-hush#1145: the server sorts the whole log. A header asks it for
// that order from the first page, and the rows show as they arrive.
const mixed = {
	...data,
	hasMore: true,
	entries: [entry(3, 'bravo'), entry(2, 'charlie'), entry(1, 'alpha')],
};
const byName = [entry(1, 'alpha'), entry(3, 'bravo'), entry(2, 'charlie')];
const sortedByObject = {
	...mixed,
	entries: byName,
	sort: { column: 'object' as const, order: 'asc' as const },
};
const objects = (screen: Awaited<ReturnType<typeof render>>) =>
	[...screen.container.querySelectorAll('tbody tr td:first-child')].map(
		(cell) => cell.textContent?.trim(),
	);
const column = (screen: Awaited<ReturnType<typeof render>>, name: string) =>
	screen.getByRole('columnheader', { name, exact: true });
const lastAddress = () =>
	(stub.replaceState.mock.lastCall?.[0] as URL | undefined)?.search;

test('a column header asks the server for that order and shows what it returns', async () => {
	stub.queryAuditLog
		.mockResolvedValueOnce(byName)
		.mockResolvedValueOnce([...byName].reverse());
	const screen = await render(AuditLog, { data: mixed });

	await column(screen, 'Object').getByRole('button').click();

	await expect
		.poll(() => objects(screen))
		.toEqual(['alpha', 'bravo', 'charlie']);
	expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
		expect.objectContaining({ sort: 'object_id', order: 'asc', limit: 26 }),
	);
	await expect
		.element(column(screen, 'Object'))
		.toHaveAttribute('aria-sort', 'ascending');
	await expect
		.element(column(screen, 'Timestamp'))
		.not.toHaveAttribute('aria-sort');
	expect(lastAddress()).toBe('?sort=object');

	await column(screen, 'Object').getByRole('button').click();

	await expect
		.poll(() => objects(screen))
		.toEqual(['charlie', 'bravo', 'alpha']);
	expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
		expect.objectContaining({ sort: 'object_id', order: 'desc' }),
	);
	expect(lastAddress()).toBe('?sort=object&order=desc');
});

test('no note limits a column sort to the loaded rows', async () => {
	const screen = await render(AuditLog, { data });

	await expect.element(screen.getByRole('table')).toBeVisible();
	expect(screen.container.textContent).not.toContain('rows loaded');
});

test('Caller has no button', async () => {
	const screen = await render(AuditLog, { data });

	expect(column(screen, 'Caller').getByRole('button').query()).toBeNull();
});

// alrayyes/hush-hush#1255: behind a proxy every row has the proxy's address,
// so neither the table nor a phone card shows it. An export still carries it.
test('neither the table nor a card shows the address the server saw', async () => {
	const screen = await render(AuditLog, { data });

	await expect.element(screen.getByRole('table')).toBeInTheDocument();
	expect(screen.container.textContent).not.toContain('203.0.113.1');
	await expect
		.element(screen.getByRole('columnheader', { name: 'IP' }))
		.not.toBeInTheDocument();
});

test('Timestamp over a column sort reads the time order again without flipping it', async () => {
	stub.queryAuditLog.mockResolvedValueOnce(newestFirst);
	const screen = await render(AuditLog, { data: sortedByObject });

	await orderButton(screen).click();

	await expect.poll(() => objects(screen)).toEqual(['newest_a', 'newest_b']);
	expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
		expect.objectContaining({ order: 'desc' }),
	);
	expect(stub.queryAuditLog.mock.lastCall?.[0].sort).toBeUndefined();
	await expect
		.element(column(screen, 'Timestamp'))
		.toHaveAttribute('aria-sort', 'descending');
	expect(lastAddress()).toBe('');
});

test('under a column sort, Next reads on from the last row in that order', async () => {
	stub.queryAuditLog.mockResolvedValueOnce([entry(4, 'delta')]);
	const screen = await render(AuditLog, { data: sortedByObject });
	const previous = pagerNav(screen).getByRole('button', { name: 'Previous' });
	await expect.element(previous).toBeDisabled();

	await pagerNav(screen).getByRole('button', { name: 'Next' }).click();

	await expect.poll(() => objects(screen)).toEqual(['delta']);
	expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
		expect.objectContaining({ sort: 'object_id', order: 'asc', cursor: 2 }),
	);
	await expect.element(previous).toBeEnabled();
});

test('a new column sort starts again at the first page', async () => {
	stub.queryAuditLog
		.mockResolvedValueOnce([entry(1, 'older_a'), entry(5, 'x')])
		.mockResolvedValueOnce(byName);
	const screen = await render(AuditLog, { data: { ...mixed, size: 1 } });
	await olderButton(screen).click();
	await expect.poll(() => objects(screen)).toEqual(['older_a']);

	await column(screen, 'Action').getByRole('button').click();

	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
			expect.objectContaining({ sort: 'action', cursor: undefined }),
		),
	);
	await expect
		.element(pagerNav(screen).getByRole('button', { name: 'Previous' }))
		.toBeDisabled();
});

test('a failed column sort puts the header and the address back', async () => {
	stub.queryAuditLog.mockRejectedValueOnce(new Error('network'));
	const screen = await render(AuditLog, { data: mixed });

	await column(screen, 'Object').getByRole('button').click();

	await expect.element(screen.getByRole('alert')).toBeVisible();
	await expect
		.element(column(screen, 'Timestamp'))
		.toHaveAttribute('aria-sort', 'descending');
	await expect
		.element(column(screen, 'Object'))
		.not.toHaveAttribute('aria-sort');
	expect(lastAddress()).toBe('');
	expect(objects(screen)).toEqual(['bravo', 'charlie', 'alpha']);
});

test('a page opened on a sorted address shows that header and query', async () => {
	const screen = await render(AuditLog, {
		data: { ...sortedByObject, order: 'asc' as const },
	});

	await expect
		.element(column(screen, 'Object'))
		.toHaveAttribute('aria-sort', 'ascending');
});

test('a failed order change leaves the address on the order the table shows', async () => {
	stub.queryAuditLog.mockRejectedValueOnce(new Error('network'));
	const screen = await render(AuditLog, { data });

	await orderButton(screen).click();

	await expect.element(screen.getByRole('alert')).toBeVisible();
	expect(lastAddress()).toBe('');
});

// The address is global: a read that fails after the reader has left must not
// rewrite the page they are on now.
test('a read that fails after the page is gone leaves the address alone', async () => {
	const read = held<never>();
	stub.queryAuditLog.mockReturnValueOnce(read.promise);
	const screen = await render(AuditLog, { data });
	await orderButton(screen).click();
	await vi.waitFor(() => expect(stub.queryAuditLog).toHaveBeenCalled());
	const writes = stub.replaceState.mock.calls.length;

	await screen.unmount();
	read.reject(new Error('network'));
	await new Promise((resolve) => setTimeout(resolve, 50));

	expect(stub.replaceState).toHaveBeenCalledTimes(writes);
});

// Back, forward and links reach a page that stays mounted through
// afterNavigate, so the column sort and the time order follow the address.
test('following a link to a column sort reads in that order', async () => {
	stub.queryAuditLog.mockResolvedValueOnce(byName);
	const screen = await render(AuditLog, { data: mixed });
	const onNavigate = stub.afterNavigate.mock.calls[0]?.[0];

	onNavigate({
		to: { url: new URL('http://localhost/audit-log?sort=object') },
	});

	await expect
		.poll(() => objects(screen))
		.toEqual(['alpha', 'bravo', 'charlie']);
	expect(stub.queryAuditLog).toHaveBeenLastCalledWith(
		expect.objectContaining({ sort: 'object_id', order: 'asc' }),
	);
});

test('following a link to the other time order reads in that order', async () => {
	stub.queryAuditLog.mockResolvedValue(oldestFirst);
	const screen = await render(AuditLog, { data });
	const onNavigate = stub.afterNavigate.mock.calls[0]?.[0];

	onNavigate({ to: { url: new URL('http://localhost/audit-log?time=asc') } });

	await vi.waitFor(() =>
		expect(stub.queryAuditLog).toHaveBeenCalledWith(
			expect.objectContaining({ order: 'asc' }),
		),
	);
	await expect
		.element(screen.getByRole('columnheader', { name: 'Timestamp' }))
		.toHaveAttribute('aria-sort', 'ascending');
});

// #1246: the count shows above the log, also when there is one page of it.
test('the count of matching entries shows above the log, with no filter to clear', async () => {
	const screen = await render(AuditLog, { data: { ...data, total: 140 } });

	await expect
		.element(screen.getByRole('status'))
		.toHaveTextContent('140 entries');
	expect(screen.getByRole('button', { name: 'Clear all' }).query()).toBeNull();
});

test('Clear all drops every filter and fetches the whole log again', async () => {
	stub.queryAuditLog.mockResolvedValue([entry(3, 'newest_a')]);
	const screen = await render(AuditLog, { data });
	await screen.getByLabelText('From').fill('2026-01-01T00:00');
	await screen.getByLabelText('To').fill('2026-02-01T00:00');
	await expect
		.element(screen.getByRole('status'))
		.toHaveTextContent('1 matching entry');

	stub.total = 2;
	await screen.getByRole('button', { name: 'Clear all' }).click();

	await expect
		.element(screen.getByRole('status'))
		.toHaveTextContent('2 entries');
	await expect.element(screen.getByLabelText('From')).toHaveValue('');
	await expect.element(screen.getByLabelText('To')).toHaveValue('');
	const last = stub.queryAuditLog.mock.lastCall?.[0];
	expect(last.from).toBeUndefined();
	expect(last.to).toBeUndefined();
});
