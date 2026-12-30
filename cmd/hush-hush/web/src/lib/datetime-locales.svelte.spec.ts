import { expect, test } from 'vitest';
import { formatRecent } from './datetime';

// In the browser project, not the Node one: CI's Node carries English locale
// data only, so French and Russian silently fall back to it there.

// CLDR's narrow form is a bare "-3 h" in some locales, which reads as a
// negative duration.
test.each([
	['fr-FR', 'il y a 3 h'],
	['ru-RU', '3 ч назад'],
])('says "ago" in words in %s', (locale, text) => {
	const shown = formatRecent(
		'2026-12-30T09:00:00Z',
		new Date('2026-12-30T12:00:00Z'),
		{ locale, timeZone: 'UTC' },
	);

	// CLDR spaces these with no-break spaces.
	expect(shown.replace(/\s/g, ' ')).toBe(text);
});
