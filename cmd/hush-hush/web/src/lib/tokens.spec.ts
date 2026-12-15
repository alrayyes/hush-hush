import { describe, expect, it } from 'vitest';
import {
	TOKEN_TTL_SECONDS_DEFAULT,
	TOKEN_TTL_SECONDS_MAX,
	TOKEN_TTL_SECONDS_MIN,
} from './api-limits';
import {
	countExpiring,
	expiringExtensions,
	expiryWarning,
	extendChoice,
	findDuplicateToken,
	TTL_DAYS,
	tokenRemaining,
	tokenStatusLabel,
	ttlDaysToSeconds,
} from './tokens';

describe('tokenStatusLabel', () => {
	it('capitalises the server-reported status for display', () => {
		expect(tokenStatusLabel('active')).toBe('Active');
		expect(tokenStatusLabel('expired')).toBe('Expired');
		expect(tokenStatusLabel('revoked')).toBe('Revoked');
	});

	it('is empty when the server sent no status, rather than guessing one', () => {
		expect(tokenStatusLabel(undefined)).toBe('');
	});
});

describe('TTL_DAYS', () => {
	it("is the spec's default and limits, in the whole days the dialogs ask for", () => {
		expect(TTL_DAYS.default * 86_400).toBe(TOKEN_TTL_SECONDS_DEFAULT);
		expect(TTL_DAYS.max * 86_400).toBeLessThanOrEqual(TOKEN_TTL_SECONDS_MAX);
		expect((TTL_DAYS.max + 1) * 86_400).toBeGreaterThan(TOKEN_TTL_SECONDS_MAX);
		expect(TTL_DAYS.min * 86_400).toBeGreaterThanOrEqual(TOKEN_TTL_SECONDS_MIN);
		expect((TTL_DAYS.min - 1) * 86_400).toBeLessThan(TOKEN_TTL_SECONDS_MIN);
	});
});

describe('ttlDaysToSeconds', () => {
	it('converts whole days to the seconds the API takes', () => {
		expect(ttlDaysToSeconds(1)).toBe(86_400);
		expect(ttlDaysToSeconds(TTL_DAYS.default)).toBe(TOKEN_TTL_SECONDS_DEFAULT);
	});
});

describe('tokenRemaining', () => {
	const now = new Date('2026-10-03T12:00:00Z');
	const in3Days = '2026-10-06T12:00:00Z';

	it('shows the time left on an active token', () => {
		expect(tokenRemaining({ status: 'active', expires_at: in3Days }, now)).toBe(
			'3d left',
		);
	});

	it('names a dead token by its status, whatever the clock says', () => {
		expect(
			tokenRemaining({ status: 'revoked', expires_at: in3Days }, now),
		).toBe('Revoked');
		expect(
			tokenRemaining({ status: 'expired', expires_at: in3Days }, now),
		).toBe('Expired');
	});

	// alrayyes/hush-hush#1132: no column says Active any more, so a live token
	// whose time left the clock can't give shows nothing rather than the word.
	it('is empty for an active token when the browser clock says the time is up', () => {
		expect(
			tokenRemaining(
				{ status: 'active', expires_at: '2026-01-01T00:00:00Z' },
				now,
			),
		).toBe('');
	});

	it('is empty when the server sent no status and the clock gives no time left', () => {
		expect(tokenRemaining({ expires_at: '2026-01-01T00:00:00Z' }, now)).toBe(
			'',
		);
	});
});

describe('findDuplicateToken', () => {
	const token = (
		overrides: Partial<{
			id: string;
			consumer: string;
			description: string;
			status: 'active' | 'expired' | 'revoked';
		}> = {},
	) => ({
		id: 'tok-1',
		consumer: 'homelab/vps-docker',
		description: 'deploy read token',
		created_at: '2026-10-01T10:00:00Z',
		status: 'active' as const,
		...overrides,
	});

	it('finds an active token for the same consumer and description', () => {
		const existing = token();

		expect(
			findDuplicateToken([existing], 'homelab/vps-docker', 'deploy read token'),
		).toBe(existing);
	});

	it('ignores a revoked or expired token', () => {
		expect(
			findDuplicateToken(
				[token({ status: 'revoked' }), token({ id: 'b', status: 'expired' })],
				'homelab/vps-docker',
				'deploy read token',
			),
		).toBeUndefined();
	});

	it('ignores another consumer or another description', () => {
		expect(
			findDuplicateToken(
				[token({ consumer: 'other' }), token({ description: 'other' })],
				'homelab/vps-docker',
				'deploy read token',
			),
		).toBeUndefined();
	});

	it('ignores surrounding whitespace in the description', () => {
		const existing = token();

		expect(
			findDuplicateToken(
				[existing],
				'homelab/vps-docker',
				'  deploy read token ',
			),
		).toBe(existing);
	});

	it('finds nothing before a consumer or description is entered', () => {
		expect(findDuplicateToken([token()], '', 'deploy read token')).toBe(
			undefined,
		);
		expect(findDuplicateToken([token()], 'homelab/vps-docker', ' ')).toBe(
			undefined,
		);
	});
});

// alrayyes/hush-hush#1251: a warning from 30 days out, in words.
describe('expiryWarning', () => {
	const now = new Date('2026-10-03T12:00:00Z');
	const day = 86_400_000;
	const warning = (ms: number) =>
		expiryWarning(
			{
				status: 'active',
				expires_at: new Date(now.getTime() + ms).toISOString(),
			},
			now,
		);

	it.each([
		[30 * day, 'Expires in 30 days'],
		[25 * day + 3_600_000, 'Expires in 25 days'],
		[day, 'Expires in 1 day'],
		[5 * 3_600_000, 'Expires in 5 hours'],
		[3_600_000, 'Expires in 1 hour'],
		[2 * 60_000, 'Expires in 2 minutes'],
		[30_000, 'Expires in under a minute'],
	])('%i ms left reads %s', (ms, text) => {
		expect(warning(ms)).toBe(text);
	});

	it('says nothing with more than 30 days left', () => {
		expect(warning(30 * day + 1)).toBeNull();
	});

	it('says nothing when the browser clock says the time is up', () => {
		expect(warning(0)).toBeNull();
	});

	it.each(['revoked', 'expired', undefined] as const)(
		'says nothing for a token whose status is %s',
		(status) => {
			expect(
				expiryWarning(
					{ status, expires_at: new Date(now.getTime() + day).toISOString() },
					now,
				),
			).toBeNull();
		},
	);

	it('counts the tokens that carry a warning', () => {
		const at = (ms: number) => ({
			status: 'active' as const,
			expires_at: new Date(now.getTime() + ms).toISOString(),
		});

		expect(countExpiring([at(day), at(40 * day), at(2 * day)], now)).toBe(2);
		expect(countExpiring([], now)).toBe(0);
	});
});

describe('extendChoice', () => {
	const now = new Date('2026-01-01T00:00:00Z');
	const at = (days: number) =>
		new Date(now.getTime() + days * 86_400_000).toISOString();

	it('offers 90 days when 90 or fewer remain', () => {
		expect(
			extendChoice({ expires_at: at(10), extendable_until: at(365) }, now).days,
		).toBe(90);
	});

	it('adds 90 to what is left when more remain', () => {
		expect(
			extendChoice({ expires_at: at(120), extendable_until: at(365) }, now)
				.days,
		).toBe(210);
	});

	it('holds the choice to the limit the server gave', () => {
		expect(
			extendChoice({ expires_at: at(120), extendable_until: at(150) }, now),
		).toEqual({ days: 150, minDays: 121, maxDays: 150 });
	});
});

describe('expiringExtensions', () => {
	const now = new Date('2026-01-01T00:00:00Z');
	const at = (days: number) =>
		new Date(now.getTime() + days * 86_400_000).toISOString();
	const tok = (
		id: string,
		days: number,
		actions: string[],
		status: 'active' | 'revoked' = 'active',
	) => ({ id, status, expires_at: at(days), allowed_actions: actions });

	it('lists active tokens near expiry that the server lets be extended', () => {
		const split = expiringExtensions(
			[tok('a', 5, ['extend', 'rotate']), tok('b', 200, ['extend'])],
			now,
		);

		expect(split.extendable.map((t) => t.id)).toEqual(['a']);
	});

	it('names an expiring token at its limit apart, since it can only be rotated', () => {
		const split = expiringExtensions([tok('a', 5, ['rotate'])], now);

		expect(split.atLimit.map((t) => t.id)).toEqual(['a']);
	});

	it('leaves out a revoked token', () => {
		const split = expiringExtensions([tok('a', 5, [], 'revoked')], now);

		expect(split.extendable).toEqual([]);
	});
});
