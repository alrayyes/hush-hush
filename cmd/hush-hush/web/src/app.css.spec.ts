import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// alrayyes/hush-hush#578 and #579: Tailwind v4 has one `--spacing` step and no
// `--spacing-N` tokens. A var() on a name that doesn't exist makes the whole
// declaration compute to nothing, with no error anywhere. The stylesheet used
// to carry eight of them.
describe('app.css', () => {
	it('uses no var(--spacing-N) token, which does not exist', () => {
		const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8');
		const lines = css
			.split('\n')
			.map((text, index) => ({ line: index + 1, text }))
			.filter(({ text }) => /var\(--spacing-\d/.test(text))
			.map(({ line, text }) => `${line}: ${text.trim()}`);

		expect(lines).toEqual([]);
	});
});

// alrayyes/hush-hush#1239: a control's edge has to reach 3:1 against what it
// sits on (WCAG 1.4.11), in every palette the stylesheet declares.
describe('input borders', () => {
	const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8');

	function luminance(hex: string): number {
		const full =
			hex.length === 4 ? hex.replace(/[0-9a-f]/gi, (c) => c + c) : hex;
		const [r, g, b] = [1, 3, 5].map((i) => {
			const v = Number.parseInt(full.slice(i, i + 2), 16) / 255;
			return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	}

	const palettes = [...css.matchAll(/\{([^{}]*--color-bg:[^{}]*)\}/g)].map(
		(m) => m[1],
	);

	it('finds every palette', () => {
		expect(palettes).toHaveLength(4);
	});

	it.each(palettes.map((body, i) => [i, body]))(
		'palette %i reaches 3:1 against the page and the surface',
		(_, body) => {
			const token = (name: string) =>
				body.match(new RegExp(`--color-${name}: (#[0-9a-f]+);`))?.[1] ?? '';
			const edge = luminance(token('control-border'));

			for (const ground of ['bg', 'surface']) {
				const under = luminance(token(ground));
				const ratio =
					(Math.max(edge, under) + 0.05) / (Math.min(edge, under) + 0.05);
				expect(ratio, ground).toBeGreaterThanOrEqual(3);
			}
		},
	);

	it('draws inputs, selects and checkboxes with it', () => {
		expect(css).toContain('--color-input: var(--color-control-border);');
	});
});
