import { beforeEach, expect, test, vi } from 'vitest';
import { load } from './+page';

// The overview counts variants and "4 of 77" from every secret, so a consumer
// filter has to hand both lists to the page (alrayyes/hush-hush#1250).
const api = vi.hoisted(() => ({
	getOwnerIdentity: vi.fn(),
	listObjects: vi.fn(),
}));

vi.mock('#lib/api.js', () => api);

const run = (address: string) => {
	const event = {
		depends: vi.fn(),
		parent: async () => ({}),
		untrack: <T>(fn: () => T) => fn(),
		url: new URL(address, 'http://localhost'),
	};

	return load(event as unknown as Parameters<typeof load>[0]) as Promise<{
		objects: unknown[];
		total: number;
		everything?: unknown[];
	}>;
};

const mine = { id: '1', slug: 'token', used_by: ['consumer_a'] };
const sibling = { id: '2', slug: 'token', used_by: ['consumer_d'] };

beforeEach(() => {
	api.listObjects.mockReset();
	api.listObjects.mockImplementation(async (usedBy?: string) =>
		usedBy ? [mine] : [mine, sibling],
	);
});

test('a consumer filter keeps every secret beside the matching ones', async () => {
	const data = await run('/?used_by=consumer_a');

	expect(data.objects).toEqual([mine]);
	expect(data.everything).toEqual([mine, sibling]);
	expect(data.total).toBe(2);
});

test('an unfiltered overview reads the list once', async () => {
	const data = await run('/');

	expect(data.objects).toEqual([mine, sibling]);
	expect(data.everything).toBeUndefined();
	expect(data.total).toBe(2);
	expect(api.listObjects).toHaveBeenCalledTimes(1);
});
