import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/api.js', () => ({
	queryAuditLogPage: vi.fn(),
	queryAuditLogFilterOptions: vi.fn(),
}));

import { queryAuditLogFilterOptions, queryAuditLogPage } from '#lib/api.js';
import { load } from './+page';

const loadPage = (search = '') =>
	load({
		parent: async () => ({}),
		untrack: <T>(fn: () => T) => fn(),
		url: new URL(`http://hush.test/audit-log${search}`),
	} as never) as unknown as Promise<{
		entries: unknown[];
		filterOptions: unknown;
		order: string;
		sort: unknown;
	}>;

describe('audit log load', () => {
	beforeEach(() => {
		vi.mocked(queryAuditLogPage).mockReset();
		vi.mocked(queryAuditLogFilterOptions).mockReset();
	});

	it('still shows the entries when the filter menus fail to load', async () => {
		vi.mocked(queryAuditLogPage).mockResolvedValue({
			entries: [
				{
					id: 1,
					object_id: 'a',
					action: 'read',
					timestamp: '2026-01-01T00:00:00Z',
					ip: '203.0.113.1',
				},
			],
			total: 1,
		} as never);
		vi.mocked(queryAuditLogFilterOptions).mockRejectedValue(
			new Error('internal error'),
		);

		const data = await loadPage();

		expect(data.entries).toHaveLength(1);
		expect(data.filterOptions).toEqual({
			object_ids: [],
			actors: [],
			callers: [],
		});
	});

	it('still fails when the entries themselves fail to load', async () => {
		vi.mocked(queryAuditLogPage).mockRejectedValue(new Error('internal error'));
		vi.mocked(queryAuditLogFilterOptions).mockResolvedValue({
			object_ids: [],
			actors: [],
			callers: [],
		});

		await expect(loadPage()).rejects.toThrow('internal error');
	});

	// alrayyes/hush-hush#1131, #1145: a reload keeps both the time order and the
	// column sort, and the column sort is what the server is asked for.
	it('asks for the column sort the address names, and hands both on', async () => {
		vi.mocked(queryAuditLogPage).mockResolvedValue({ entries: [], total: 0 });
		vi.mocked(queryAuditLogFilterOptions).mockResolvedValue({
			object_ids: [],
			actors: [],
			callers: [],
		});

		const data = await loadPage('?time=asc&sort=action&order=desc');

		expect(queryAuditLogPage).toHaveBeenCalledWith({
			sort: 'action',
			order: 'desc',
			limit: 26,
		});
		expect(data.order).toBe('asc');
		expect(data.sort).toEqual({ column: 'action', order: 'desc' });
	});

	it('asks for the time order when the address sorts no column', async () => {
		vi.mocked(queryAuditLogPage).mockResolvedValue({ entries: [], total: 0 });
		vi.mocked(queryAuditLogFilterOptions).mockResolvedValue({
			object_ids: [],
			actors: [],
			callers: [],
		});

		await loadPage('?time=asc');

		expect(queryAuditLogPage).toHaveBeenCalledWith({ order: 'asc', limit: 26 });
	});
});
