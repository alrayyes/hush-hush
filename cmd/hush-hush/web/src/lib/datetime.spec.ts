import { describe, expect, it } from 'vitest';
import {
	formatDate,
	formatExact,
	formatRecent,
	formatRemaining,
	formatShortDate,
	formatTimestamp,
} from './datetime';

describe('formatTimestamp', () => {
	it('formats an ISO instant as a medium date + short time', () => {
		expect(
			formatTimestamp('2026-09-20T14:53:00Z', {
				locale: 'en-US',
				timeZone: 'UTC',
			}),
		).toBe('Sep 20, 2026, 2:53 PM');
	});

	it('renders a different instant distinctly, not a fixed placeholder', () => {
		expect(
			formatTimestamp('2026-01-01T00:00:00Z', {
				locale: 'en-US',
				timeZone: 'UTC',
			}),
		).toBe('Jan 1, 2026, 12:00 AM');
	});
});

describe('formatDate', () => {
	it('formats an ISO instant as a medium date with no time', () => {
		expect(
			formatDate('2026-10-11T12:55:00Z', { locale: 'en-US', timeZone: 'UTC' }),
		).toBe('Oct 11, 2026');
	});

	it('takes the day in the viewer timezone, not UTC', () => {
		expect(
			formatDate('2026-10-11T23:30:00Z', {
				locale: 'en-US',
				timeZone: 'Europe/Amsterdam',
			}),
		).toBe('Oct 12, 2026');
	});
});

const utc = { locale: 'en-US', timeZone: 'UTC' };

describe('formatRecent', () => {
	const now = new Date('2026-12-30T12:00:00Z');
	const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
	const minute = 60_000;
	const hour = 60 * minute;
	const day = 24 * hour;

	it.each([
		[30_000, 'now'],
		[5 * minute, '5m ago'],
		[3 * hour + 59 * minute, '3h ago'],
		[day, '1d ago'],
		[7 * day, '7d ago'],
	])('reads %i ms old as %s', (age, text) => {
		expect(formatRecent(ago(age), now, utc)).toBe(text);
	});

	it('reads an instant ahead of the browser clock as now', () => {
		expect(formatRecent(ago(-5 * minute), now, utc)).toBe('now');
	});

	// CLDR's narrow form is a bare "-3 h" in some locales, which reads as a
	// negative duration.
	it.each([
		['fr-FR', 'il y a 3 h'],
		['ru-RU', '3 ч назад'],
	])('says "ago" in words in %s', (locale, text) => {
		const shown = formatRecent(ago(3 * hour), now, {
			locale,
			timeZone: 'UTC',
		});

		// CLDR spaces these with no-break spaces.
		expect(shown.replace(/\s/g, ' ')).toBe(text);
	});

	it('turns into the date once older than 7 days', () => {
		expect(formatRecent(ago(7 * day + 1), now, utc)).toBe('Dec 23');
	});
});

describe('formatShortDate', () => {
	const now = new Date('2026-12-30T12:00:00Z');

	it('leaves out the current year', () => {
		expect(formatShortDate('2026-03-12T10:00:00Z', now, utc)).toBe('Mar 12');
	});

	it('names any other year', () => {
		expect(formatShortDate('2025-03-12T10:00:00Z', now, utc)).toBe(
			'Mar 12, 2025',
		);
	});

	it('compares years in the viewer timezone', () => {
		expect(
			formatShortDate('2025-12-31T23:30:00Z', now, {
				locale: 'en-US',
				timeZone: 'Europe/Amsterdam',
			}),
		).toBe('Jan 1');
	});
});

describe('formatExact', () => {
	it('gives the date, the time to the second and the zone', () => {
		expect(formatExact('2026-09-20T14:53:07Z', utc)).toBe(
			'Sep 20, 2026, 2:53:07 PM UTC',
		);
	});
});

describe('formatRemaining', () => {
	const now = new Date('2026-10-02T12:00:00Z');
	const inMs = (ms: number) => new Date(now.getTime() + ms).toISOString();
	const minute = 60_000;
	const hour = 60 * minute;
	const day = 24 * hour;

	it('counts whole days once a day or more is left', () => {
		expect(formatRemaining(inMs(3 * day + 5 * hour), now)).toBe('3d left');
		expect(formatRemaining(inMs(day), now)).toBe('1d left');
	});

	it('counts whole hours under a day', () => {
		expect(formatRemaining(inMs(23 * hour + 59 * minute), now)).toBe(
			'23h left',
		);
		expect(formatRemaining(inMs(hour), now)).toBe('1h left');
	});

	it('counts whole minutes under an hour', () => {
		expect(formatRemaining(inMs(59 * minute), now)).toBe('59m left');
		expect(formatRemaining(inMs(minute), now)).toBe('1m left');
	});

	it('says under a minute rather than rounding to zero', () => {
		expect(formatRemaining(inMs(30_000), now)).toBe('<1m left');
	});

	it('gives no label once the browser clock says the time is up, so the card shows the status instead', () => {
		expect(formatRemaining(inMs(0), now)).toBeNull();
		expect(formatRemaining(inMs(-day), now)).toBeNull();
	});
});
