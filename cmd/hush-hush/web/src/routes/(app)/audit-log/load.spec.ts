import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/api.js', () => ({
	queryAuditLog: vi.fn(),
	queryAuditLogFilterOptions: vi.fn(),
}));

import { queryAuditLog, queryAuditLogFilterOptions } from '#lib/api.js';
import { load } from './+page';

const loadPage = (search = '') =>
	load({
		url: new URL(`http://hush.test/audit-log${search}`),
	} as never) as unknown as Promise<{
		entries: unknown[];
		filterOptions: unknown;
		order: string;
		sort: unknown;
	}>;

describe('audit log load', () => {
	beforeEach(() => {
		vi.mocked(queryAuditLog).mockReset();
		vi.mocked(queryAuditLogFilterOptions).mockReset();
	});

	it('still shows the entries when the filter menus fail to load', async () => {
		vi.mocked(queryAuditLog).mockResolvedValue([
			{
				id: 1,
				object_id: 'a',
				action: 'read',
				timestamp: '2026-01-01T00:00:00Z',
				ip: '203.0.113.1',
			},
		] as never);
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
		vi.mocked(queryAuditLog).mockRejectedValue(new Error('internal error'));
		vi.mocked(queryAuditLogFilterOptions).mockResolvedValue({
			object_ids: [],
			actors: [],
			callers: [],
		});

		await expect(loadPage()).rejects.toThrow('internal error');
	});

	// alrayyes/hush-hush#1131: a reload keeps both the server's order and the
	// column the loaded rows were sorted by.
	it('asks for the order the address names and hands on the column sort', async () => {
		vi.mocked(queryAuditLog).mockResolvedValue([]);
		vi.mocked(queryAuditLogFilterOptions).mockResolvedValue({
			object_ids: [],
			actors: [],
			callers: [],
		});

		const data = await loadPage('?time=asc&sort=action&order=desc');

		expect(queryAuditLog).toHaveBeenCalledWith({ order: 'asc', limit: 26 });
		expect(data.order).toBe('asc');
		expect(data.sort).toEqual({ column: 'action', order: 'desc' });
	});
});
