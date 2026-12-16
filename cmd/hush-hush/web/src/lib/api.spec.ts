import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	checkSession,
	deleteObject,
	getHealth,
	getObjectValue,
	getPreferences,
	listConsumerDirectory,
	listObjects,
	listTokens,
	listVariants,
	NetworkError,
	patchObject,
	putTheme,
	queryAuditLog,
	setConsumerPublicKey,
	updateObject,
} from './api';
import { CONSUMERS_PAGE_SIZE_MAX, PAGE_LIMIT_MAX } from './api-limits';

describe('listConsumerDirectory', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('asks for pages of the size the API spec caps them at', async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(JSON.stringify({ consumers: [], total: 0 }), {
				status: 200,
			}),
		);
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { cookie: '' });

		await listConsumerDirectory();

		const url = new URL(fetchMock.mock.calls[0][0], 'http://localhost');
		expect(url.searchParams.get('page_size')).toBe(
			String(CONSUMERS_PAGE_SIZE_MAX),
		);
	});
});

describe('queryAuditLog', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('sends each action as its own repeated parameter', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(new Response('[]', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { cookie: '' });

		await queryAuditLog({
			action: ['create', 'delete'],
			not_action: ['read'],
		});

		const url = new URL(fetchMock.mock.calls[0][0], 'http://localhost');
		expect(url.searchParams.getAll('action')).toEqual(['create', 'delete']);
		expect(url.searchParams.getAll('not_action')).toEqual(['read']);
	});
});

describe('updateObject', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function stubFetch() {
		const fetchMock = vi
			.fn()
			.mockImplementation(
				async () =>
					new Response(JSON.stringify({ slug: 'a' }), { status: 200 }),
			);
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { cookie: '' });

		return fetchMock;
	}

	const sentBody = (fetchMock: ReturnType<typeof stubFetch>) =>
		JSON.parse(fetchMock.mock.calls[0][1].body);

	it('leaves tags out of the request when none are passed', async () => {
		const fetchMock = stubFetch();

		await updateObject('a', 'sealed', ['x']);

		expect(sentBody(fetchMock)).not.toHaveProperty('tags');
	});

	it('sends the new tags, and an empty array to clear them', async () => {
		const fetchMock = stubFetch();

		await updateObject('a', 'sealed', ['x'], false, ['prod']);
		expect(sentBody(fetchMock).tags).toEqual(['prod']);

		fetchMock.mockClear();
		await updateObject('a', 'sealed', ['x'], false, []);
		expect(sentBody(fetchMock).tags).toEqual([]);
	});
});

// alrayyes/hush-hush#677: the list endpoints page on request and #662 will
// make a page the default, so the UI asks for pages itself and keeps going
// until it has every row. The page size is the spec's own cap.
describe('the paged list calls', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const rows = (count: number) =>
		Array.from({ length: count }, (_, i) => ({ id: String(i) }));

	function stubPages(pages: { rows: unknown[]; total?: number }[]) {
		const fetchMock = vi.fn();
		for (const page of pages) {
			fetchMock.mockResolvedValueOnce(
				new Response(JSON.stringify(page.rows), {
					status: 200,
					headers:
						page.total === undefined
							? {}
							: { 'X-Total-Count': String(page.total) },
				}),
			);
		}
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { cookie: '' });

		return fetchMock;
	}

	const urls = (fetchMock: ReturnType<typeof stubPages>) =>
		fetchMock.mock.calls.map((call) => String(call[0]));

	it('asks for a page the size the spec caps it at', async () => {
		const fetchMock = stubPages([{ rows: rows(2), total: 2 }]);

		await listTokens();

		expect(urls(fetchMock)).toEqual([
			`/tokens?limit=${PAGE_LIMIT_MAX}&offset=0`,
		]);
	});

	it('keeps asking until it has as many rows as X-Total-Count says', async () => {
		const fetchMock = stubPages([
			{ rows: rows(PAGE_LIMIT_MAX), total: PAGE_LIMIT_MAX + 3 },
			{ rows: rows(3), total: PAGE_LIMIT_MAX + 3 },
		]);

		const tokens = await listTokens();

		expect(tokens).toHaveLength(PAGE_LIMIT_MAX + 3);
		expect(urls(fetchMock)).toEqual([
			`/tokens?limit=${PAGE_LIMIT_MAX}&offset=0`,
			`/tokens?limit=${PAGE_LIMIT_MAX}&offset=${PAGE_LIMIT_MAX}`,
		]);
	});

	it('stops on an empty page even when the total says there is more', async () => {
		const fetchMock = stubPages([
			{ rows: rows(PAGE_LIMIT_MAX), total: 10_000 },
			{ rows: [], total: 10_000 },
		]);

		const tokens = await listTokens();

		expect(tokens).toHaveLength(PAGE_LIMIT_MAX);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('stops after a short page when the response carries no total', async () => {
		const fetchMock = stubPages([{ rows: rows(4) }]);

		await listTokens();

		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('keeps the used_by filter on every page of the secrets list', async () => {
		const fetchMock = stubPages([{ rows: rows(1), total: 1 }]);

		await listObjects('homelab');

		expect(urls(fetchMock)).toEqual([
			`/objects?used_by=homelab&limit=${PAGE_LIMIT_MAX}&offset=0`,
		]);
	});

	it('asks for the variants of one name by slug', async () => {
		const fetchMock = stubPages([{ rows: rows(2), total: 2 }]);

		await listVariants('release_token', 'ci');

		expect(urls(fetchMock)).toEqual([
			`/objects?slug=release_token&used_by=ci&limit=${PAGE_LIMIT_MAX}&offset=0`,
		]);
	});
});

// alrayyes/hush-hush#761: a session-gated probe answers 401 to an anonymous
// visitor, and the browser logs every 401 to the console whether or not the
// code catches it. /auth/status answers 200 either way.
describe('checkSession', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function stubStatus(body: { bootstrapped: boolean; authenticated: boolean }) {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { cookie: '' });

		return fetchMock;
	}

	it('asks /auth/status, which never answers 401, instead of a gated list', async () => {
		const fetchMock = stubStatus({ bootstrapped: true, authenticated: true });

		await checkSession();

		expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
			'/auth/status',
		]);
	});

	it('is true when the server says the visitor has a session', async () => {
		stubStatus({ bootstrapped: true, authenticated: true });

		expect(await checkSession()).toBe(true);
	});

	it('is false, without throwing, when the server says there is none', async () => {
		stubStatus({ bootstrapped: true, authenticated: false });

		expect(await checkSession()).toBe(false);
	});
});

// alrayyes/hush-hush#670: a name can hold several variants, and a session
// has to say which one it means with ?id= or the API answers 409.
describe('variant id', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function stubFetch() {
		const fetchMock = vi
			.fn()
			.mockImplementation(async () => new Response('{}', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { cookie: '' });

		return fetchMock;
	}

	const calledUrl = (fetchMock: ReturnType<typeof stubFetch>) =>
		String(fetchMock.mock.calls[0][0]);

	it('reads one variant by id', async () => {
		const fetchMock = stubFetch();

		await getObjectValue('a b', 'u-1');

		expect(calledUrl(fetchMock)).toMatch(/\/objects\/a%20b\?id=u-1$/);
	});

	it('updates one variant by id', async () => {
		const fetchMock = stubFetch();

		await updateObject('a', 'sealed', ['x'], false, undefined, 'u-1');

		expect(calledUrl(fetchMock)).toMatch(/\/objects\/a\?id=u-1$/);
	});

	it('deletes one variant by id', async () => {
		const fetchMock = stubFetch();

		await deleteObject('a', 'u-1');

		expect(calledUrl(fetchMock)).toMatch(/\/objects\/a\?id=u-1$/);
		expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
	});

	it('leaves the query off when no id is given', async () => {
		const fetchMock = stubFetch();

		await getObjectValue('a');

		expect(calledUrl(fetchMock)).toMatch(/\/objects\/a$/);
	});
});

describe('setConsumerPublicKey', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('PATCHes only public_key to the consumer', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(
				new Response(JSON.stringify({ name: 'ci/a' }), { status: 200 }),
			);
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { cookie: '' });

		await setConsumerPublicKey('ci/a', 'age1abc');

		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toMatch(/\/consumers\/ci\/a$/);
		expect(init.method).toBe('PATCH');
		expect(JSON.parse(init.body)).toEqual({ public_key: 'age1abc' });
	});
});

describe('patchObject', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function stubFetch() {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(
				new Response(JSON.stringify({ slug: 'b' }), { status: 200 }),
			);
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { cookie: '' });

		return fetchMock;
	}

	it('PATCHes only the fields it is given, to the variant it names', async () => {
		const fetchMock = stubFetch();

		await patchObject('a', 'variant-1', { description: 'new' });

		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toMatch(/\/objects\/a\?id=variant-1$/);
		expect(init.method).toBe('PATCH');
		expect(JSON.parse(init.body)).toEqual({ description: 'new' });
	});

	it('sends an empty description and empty tags, which clear them', async () => {
		const fetchMock = stubFetch();

		await patchObject('a', 'v', { description: '', tags: [], slug: 'b' });

		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
			description: '',
			tags: [],
			slug: 'b',
		});
	});
});

// alrayyes/hush-hush#1236: the error page tells a dropped connection from a 500
// by the type of what's thrown.
describe('a request that gets no response', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('throws a NetworkError, not an ApiError', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
		);

		await expect(getHealth()).rejects.toBeInstanceOf(NetworkError);
	});
});

describe('preferences', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function stubFetch(body: unknown) {
		const fetchMock = vi
			.fn()
			.mockImplementation(
				async () => new Response(JSON.stringify(body), { status: 200 }),
			);
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { cookie: 'csrf_token=abc' });

		return fetchMock;
	}

	it('reads the saved theme from GET /preferences', async () => {
		const fetchMock = stubFetch({ theme: 'dark' });

		const prefs = await getPreferences();

		expect(fetchMock.mock.calls[0][0]).toBe('/preferences');
		expect(prefs.theme).toBe('dark');
	});

	it('saves a theme with PUT /preferences and the CSRF token', async () => {
		const fetchMock = stubFetch({ theme: 'light' });

		await putTheme('light');

		const [path, init] = fetchMock.mock.calls[0];
		expect(path).toBe('/preferences');
		expect(init.method).toBe('PUT');
		expect(JSON.parse(init.body)).toEqual({ theme: 'light' });
		expect(new Headers(init.headers).get('X-CSRF-Token')).toBe('abc');
	});
});
