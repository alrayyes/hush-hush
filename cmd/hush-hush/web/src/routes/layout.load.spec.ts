import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkSession, NetworkError } from '#lib/api.js';
import { load } from './+layout.js';

vi.mock('#lib/api.js', () => ({
	checkSession: vi.fn(),
	getHealth: vi.fn(),
	NetworkError: class NetworkError extends Error {},
}));
vi.mock('#lib/health.js', () => ({
	healthSummary: async () => ({
		version: 'v1',
		healthy: true,
		environment: undefined,
	}),
}));

const run = () => load({ depends: () => {} } as never);

// app.html's loading shell reads this flag to decide whether to draw the nav.
describe('the signed-in flag', () => {
	beforeEach(() => {
		const stored = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => stored.get(key) ?? null,
			setItem: (key: string, value: string) => stored.set(key, value),
			removeItem: (key: string) => stored.delete(key),
		});
	});

	it('is set when the session answers yes', async () => {
		vi.mocked(checkSession).mockResolvedValue(true);
		await run();
		expect(localStorage.getItem('signed-in')).toBe('1');
	});

	it('is removed when the session answers no', async () => {
		localStorage.setItem('signed-in', '1');
		vi.mocked(checkSession).mockResolvedValue(false);
		await run();
		expect(localStorage.getItem('signed-in')).toBeNull();
	});

	it('is left alone when there is no answer', async () => {
		localStorage.setItem('signed-in', '1');
		vi.mocked(checkSession).mockRejectedValue(new NetworkError());
		await run();
		expect(localStorage.getItem('signed-in')).toBe('1');
	});
});
