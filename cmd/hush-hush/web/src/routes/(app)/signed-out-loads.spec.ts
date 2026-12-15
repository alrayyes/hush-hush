import { afterEach, describe, expect, it, vi } from 'vitest';

// Every page under (app), found rather than listed, so a new one is covered
// without anyone remembering (#1316).
const pages = import.meta.glob<{ load: (event: never) => unknown }>(
	'./**/+page.ts',
	{ eager: true },
);

describe('a page load whose sign-in check fails', () => {
	afterEach(() => vi.unstubAllGlobals());

	it.each(Object.entries(pages))('%s asks for nothing', async (_, module) => {
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);
		const signedOut = new Error('signed out');
		// A tracked wait reruns the load when Sign out rechecks the session.
		let untracked = false;
		let waitedUntracked: boolean | undefined;

		await expect(
			Promise.resolve(
				module.load({
					fetch,
					depends: () => {},
					params: { slug: 'x' },
					url: new URL('http://localhost/'),
					parent: async () => {
						waitedUntracked = untracked;
						throw signedOut;
					},
					untrack: <T>(fn: () => T) => {
						untracked = true;
						try {
							return fn();
						} finally {
							untracked = false;
						}
					},
				} as never),
			),
		).rejects.toBe(signedOut);
		expect(fetch).not.toHaveBeenCalled();
		expect(waitedUntracked).toBe(true);
	});
});
