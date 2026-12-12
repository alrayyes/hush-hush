import { expect, test } from 'vitest';
import { TAG_DOTS, tagDot } from './tagColour.js';

test('a tag keeps its colour', () => {
	expect(tagDot('deploy')).toBe(tagDot('deploy'));
});

// The hash has to spread: names that differ by one letter aren't one colour.
test('different tags are spread over every colour', () => {
	const names = ['ci', 'deploy', 'backups', 'dns', 'staging', 'prod', 'email'];
	const used = new Set(
		[...names, ...names.map((n) => `${n}-2`)].map((n) => tagDot(n)),
	);
	expect(used.size).toBe(TAG_DOTS.length);
});
