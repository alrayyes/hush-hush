import { afterEach, describe, expect, it, vi } from 'vitest';
import { load } from './+page';

// alrayyes/hush-hush#1260: opening one secret fetched every secret. The load
// runs against a stubbed server here, so what it asks for is what is checked.
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

function stubServer(objects: { id: string; slug: string }[]) {
	const requests: URL[] = [];
	const json = (body: unknown) =>
		new Response(JSON.stringify(body), {
			headers: { 'X-Total-Count': String(objects.length) },
		});
	vi.stubGlobal('document', { cookie: '' });
	vi.stubGlobal('fetch', async (input: string) => {
		const url = new URL(input, 'http://hush.test');
		requests.push(url);
		if (url.pathname === '/objects') return json(objects);
		if (url.pathname === '/consumers') {
			return json({ consumers: [], total: 0 });
		}
		if (url.pathname === '/audit-log') return json([]);
		if (url.pathname === '/auth/identity') return json({});

		return new Response('sealed');
	});

	return requests;
}

const loadPage = (search = '') =>
	load({
		depends: () => {},
		parent: async () => ({}),
		untrack: <T>(fn: () => T) => fn(),
		params: { slug: 'release_token' },
		url: new URL(`http://hush.test/secrets/release_token${search}`),
	} as never) as Promise<Record<string, unknown>>;

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('secret page load', () => {
	it('asks the object list for this name only', async () => {
		const requests = stubServer([{ id: id(1), slug: 'release_token' }]);

		await loadPage();

		const lists = requests.filter((u) => u.pathname === '/objects');
		expect(lists.length).toBeGreaterThan(0);
		for (const url of lists) {
			expect(url.searchParams.get('slug')).toBe('release_token');
		}
	});

	// Fetching the value records a read, so opening the page must not do it
	// (alrayyes/hush-hush#1408): Copy sealed value fetches it on press.
	it('does not fetch the sealed value, so opening it records no read', async () => {
		const requests = stubServer([{ id: id(1), slug: 'release_token' }]);

		const data = await loadPage();

		expect(requests.filter((u) => u.pathname.startsWith('/objects/'))).toEqual(
			[],
		);
		expect(data).not.toHaveProperty('value');
	});

	it('says not found when the name has no such variant', async () => {
		stubServer([{ id: id(1), slug: 'release_token' }]);

		const data = await loadPage(`?id=${id(9)}`);

		expect(data.notFound).toBe(true);
	});

	it('still offers every variant of the name', async () => {
		stubServer([
			{ id: id(1), slug: 'release_token' },
			{ id: id(2), slug: 'release_token' },
		]);

		const data = await loadPage();

		expect(data.chooseVariant).toBe(true);
		expect(data.variants).toHaveLength(2);
	});
});
