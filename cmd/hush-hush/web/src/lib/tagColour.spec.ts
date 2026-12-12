import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { TAG_DOTS, tagDot } from './tagColour.js';

const css = readFileSync('src/app.css', 'utf8');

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

// Every dot colour, in every theme block of app.css, has to be seen against
// that theme's backgrounds (3:1), not only the ones a journey happens to hash to.
const luminance = (hex: string) => {
	const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
	const [r = 0, g = 0, b = 0] = [1, 3, 5]
		.map((i) => Number.parseInt(full.slice(i, i + 2), 16) / 255)
		.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

test('every dot colour has 3:1 on its theme backgrounds', () => {
	const themes = [...css.matchAll(/\{[^{}]*--color-tag-blue:[^{}]*\}/g)].map(
		([block]) =>
			new Map(
				[...block.matchAll(/--color-([a-z-]+): (#[0-9a-f]+);/gi)].map(
					(m) => [m[1] ?? '', m[2] ?? ''] as const,
				),
			),
	);
	expect(themes).toHaveLength(4);

	for (const theme of themes) {
		for (const dot of TAG_DOTS) {
			const colour = theme.get(dot.replace('bg-', '')) ?? '';
			for (const behind of ['bg', 'surface', 'border-subtle']) {
				const [lo = 0, hi = 0] = [
					luminance(colour),
					luminance(theme.get(behind) ?? ''),
				].sort((a, b) => a - b);
				expect(
					(hi + 0.05) / (lo + 0.05),
					`${dot} ${colour} on ${behind}`,
				).toBeGreaterThanOrEqual(3);
			}
		}
	}
});
