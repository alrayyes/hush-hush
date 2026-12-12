// alrayyes/hush-hush#577: the list pages render twice, a card list under md
// and a table from md up. Nothing tied the two together, so they drifted: a
// desktop visitor had no way into a secret's detail page. These checks read a
// row at a phone width and at a desktop width and fail when an action or a
// fact is in one layout and not the other.
//
// A difference that is meant has to be named in the spec, with why. It is
// then visible in review, not found later by a user.
import { expect, type Locator, type Page } from '@playwright/test';

export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1280, height: 800 };

export interface ListParity {
	/** The page the list lives on. */
	path: string;
	/** aria-label of the card list; the table is the one beside it. */
	list: string;
	/** Names of the rows (slugs, consumers) stripped from action names, so
	 * "Copy slug foo" and "Copy slug" compare as the same action. */
	ids: string[];
	/** Spellings that are the same action: { '1 token': '{tokens}' }. */
	same?: Record<string, string>;
	/** Actions that are in one layout only on purpose, with the reason. */
	only?: { cards?: Record<string, string>; table?: Record<string, string> };
	/** Facts a row shows in both layouts. `times` is how often the pattern
	 * must occur, for a value that appears for two fields (created by,
	 * updated by). */
	facts: Record<string, { pattern: RegExp; times?: number }>;
}

interface RowReading {
	layout: 'cards' | 'table' | 'none';
	actions: string[];
	text: string;
}

async function readRow(page: Page, list: string): Promise<RowReading> {
	return page.evaluate((listLabel) => {
		const visible = (el: Element | null) =>
			!!el && (el as HTMLElement).offsetParent !== null;
		const ul = document.querySelector(
			`ul[aria-label="${listLabel}"]`,
		) as HTMLElement | null;
		const table = ul?.parentElement?.querySelector('table.responsive-table');
		const row = visible(ul)
			? ul?.querySelector('li')
			: visible(table ?? null)
				? table?.querySelector('tbody tr')
				: null;

		if (!row) return { layout: 'none', actions: [], text: '' };

		return {
			layout: visible(ul) ? 'cards' : 'table',
			actions: [...row.querySelectorAll('button, a')]
				.filter(visible)
				.map((el) =>
					(el.getAttribute('aria-label') || el.textContent || '')
						.replace(/\s+/g, ' ')
						.trim(),
				),
			text: (row as HTMLElement).innerText.replace(/\s+/g, ' '),
		};
	}, list);
}

function normalise(name: string, spec: ListParity): string {
	let out = name;

	for (const id of spec.ids) out = out.split(id).join('{row}');
	out = out.replace(/\s+/g, ' ').trim();

	return spec.same?.[out] ?? out;
}

async function readAt(
	page: Page,
	spec: ListParity,
	size: { width: number; height: number },
) {
	await page.setViewportSize(size);
	await page.goto(spec.path);
	// Reload while the row is missing: a page opened just after the data was
	// written can load before it is committed, and would otherwise wait for a
	// row that never appears on that load.
	await expect
		.poll(
			async () => {
				const { layout } = await readRow(page, spec.list);
				if (layout === 'none') await page.reload();

				return layout;
			},
			{
				message: `${spec.list} has a visible row at ${size.width}px`,
				timeout: 30_000,
			},
		)
		.not.toBe('none');
	const reading = await readRow(page, spec.list);

	return {
		reading,
		actions: reading.actions.map((name) => normalise(name, spec)),
	};
}

// expectListParity checks one list on its own page in the same signed-in
// context, so the journey's own page keeps its state.
export async function expectListParity(page: Page, spec: ListParity) {
	const checker = await page.context().newPage();

	try {
		const cards = await readAt(checker, spec, PHONE);
		const table = await readAt(checker, spec, DESKTOP);

		expect(cards.reading.layout).toBe('cards');
		expect(table.reading.layout).toBe('table');

		// alrayyes/hush-hush#578: the table's cells keep their own padding, so
		// neighbouring values don't read as one string, and the table fits the
		// page without scrolling sideways.
		const metrics = await checker.evaluate((listLabel) => {
			const ul = document.querySelector(`ul[aria-label="${listLabel}"]`);
			const cell = ul?.parentElement?.querySelector(
				'table.responsive-table tbody td',
			);

			return {
				padding: cell
					? Number.parseFloat(getComputedStyle(cell).paddingLeft)
					: 0,
				scrollWidth: document.documentElement.scrollWidth,
				clientWidth: document.documentElement.clientWidth,
			};
		}, spec.list);

		// alrayyes/hush-hush#1132: every cell in a row ends on the same line. An
		// Actions cell made display: flex stops being a table cell, so it no
		// longer stretches to the row's height and its border sits higher.
		// (Sideways overflow is the page scrollWidth check below, at 1280px, and
		// the per-page width loops, which is where an auto-layout table shows it.)
		const misaligned = await checker.evaluate((listLabel) => {
			const ul = document.querySelector(`ul[aria-label="${listLabel}"]`);
			const rows = ul?.parentElement?.querySelectorAll(
				'table.responsive-table tbody tr',
			);

			return [...(rows ?? [])].flatMap((tr) => {
				const bottoms = new Set(
					[...tr.querySelectorAll('td')].map((td) =>
						Math.round(td.getBoundingClientRect().bottom),
					),
				);

				return bottoms.size > 1
					? [tr.textContent?.trim().slice(0, 40) ?? '']
					: [];
			});
		}, spec.list);

		expect(
			misaligned,
			`${spec.list}: every table cell shares its row's bottom edge`,
		).toEqual([]);

		expect(
			metrics.padding,
			`${spec.list}: table cells have horizontal padding`,
		).toBeGreaterThan(0);
		expect(
			metrics.scrollWidth,
			`${spec.list}: the table fits a ${DESKTOP.width}px page`,
		).toBeLessThanOrEqual(metrics.clientWidth);

		const without = (actions: string[], skip: Record<string, string> = {}) =>
			actions.filter((name) => !(name in skip)).sort();

		expect(
			without(cards.actions, spec.only?.cards),
			`${spec.list}: card actions match the table's`,
		).toEqual(without(table.actions, spec.only?.table));

		for (const [label, { pattern, times = 1 }] of Object.entries(spec.facts)) {
			const global = new RegExp(pattern.source, `${pattern.flags}g`);

			for (const [layout, text] of [
				['cards', cards.reading.text],
				['table', table.reading.text],
			] as const) {
				expect(
					(text.match(global) ?? []).length,
					`${spec.list}: the ${layout} show ${label} (row: ${text})`,
				).toBeGreaterThanOrEqual(times);
			}
		}
	} finally {
		await checker.close();
	}
}

// expectNavParity checks that the top nav and the bottom nav lead to the same
// places, in the same order.
export async function expectNavParity(page: Page) {
	const checker = await page.context().newPage();

	try {
		await checker.setViewportSize(DESKTOP);
		await checker.goto('/');
		const top = checker.getByRole('navigation', {
			name: 'Primary',
			exact: true,
		});
		await expect(top).toBeVisible();
		const topLinks = await top.getByRole('link').allInnerTexts();

		await checker.setViewportSize(PHONE);
		const bottom = checker.getByRole('navigation', {
			name: 'Primary (mobile)',
		});
		await expect(bottom).toBeVisible();
		await expect(top).toBeHidden();
		const bottomLinks = await bottom.getByRole('link').allInnerTexts();

		expect(topLinks.length).toBeGreaterThan(0);
		expect(bottomLinks.map((name) => name.trim())).toEqual(
			topLinks.map((name) => name.trim()),
		);
	} finally {
		await checker.close();
	}
}

// 44x44px is the minimum touch target (WCAG 2.5.5): each control is measured
// where it is drawn, so a utility class that shrinks one fails here.
export async function expectTouchTargets(controls: Locator[]) {
	for (const control of controls) {
		// Buttons animate their size, so right after a resize from a wide screen
		// they are still growing back to 44px (#1241).
		await expect(async () => {
			const box = await control.boundingBox();
			expect(box?.width).toBeGreaterThanOrEqual(44);
			expect(box?.height).toBeGreaterThanOrEqual(44);
		}).toPass();
	}
}

// alrayyes/hush-hush#1235: with long names, descriptions and tags, the Secrets
// list is two columns of cards below 1024px and a table that fits from there.
export async function expectSecretsFit(page: Page, slugs: string[]) {
	const list = page.getByRole('list', { name: 'Secrets' });
	const table = page.locator('table.responsive-table');
	const overflow = () =>
		page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		);

	await page.setViewportSize({ width: 768, height: 900 });
	await page.goto('/');
	await expect(list).toBeVisible();
	await expect(table).toBeHidden();
	expect(await overflow(), 'no sideways scroll at 768px').toBeLessThanOrEqual(
		0,
	);
	const columns = await list.evaluate(
		(ul) =>
			new Set(
				[...ul.children].map((li) =>
					Math.round(li.getBoundingClientRect().left),
				),
			).size,
	);
	expect(columns, 'two card columns at 768px').toBe(2);
	for (const slug of slugs) {
		const name = list.getByText(slug, { exact: true });
		expect(
			await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
			`${slug} is not truncated at 768px`,
		).toBe(true);
	}

	await page.setViewportSize({ width: 1023, height: 900 });
	await expect(list).toBeVisible();
	await expect(table).toBeHidden();
	await page.setViewportSize({ width: 1024, height: 900 });
	await expect(list).toBeHidden();
	await expect(table).toBeVisible();
	expect(await overflow(), 'no sideways scroll at 1024px').toBeLessThanOrEqual(
		0,
	);

	await page.setViewportSize(DESKTOP);
	await expect(table).toBeVisible();
	await expect(
		table.getByRole('columnheader', { name: 'Created', exact: true }),
	).toHaveCount(0);
	const measured = await table.evaluate((el) => {
		const lines = (node: Element) =>
			Math.round(
				node.getBoundingClientRect().height /
					Number.parseFloat(getComputedStyle(node).lineHeight),
			);
		const widths = [...el.querySelectorAll('thead th')].map(
			(th) => th.getBoundingClientRect().width,
		);

		return {
			spill: el.scrollWidth - (el.parentElement?.clientWidth ?? 0),
			descriptionLines: Math.max(
				...[...el.querySelectorAll('td[data-label="Description"] > span')].map(
					lines,
				),
			),
			dateLines: Math.max(...[...el.querySelectorAll('td time')].map(lines)),
			description: widths[1],
			widestOther: Math.max(widths[0], widths[2], widths[3]),
		};
	});
	expect(measured.spill, 'the table fits its container').toBeLessThanOrEqual(0);
	expect(measured.descriptionLines).toBeLessThanOrEqual(2);
	expect(measured.dateLines, 'each date sits on one line').toBe(1);
	expect(
		measured.description,
		'the description takes the free width',
	).toBeGreaterThan(measured.widestOther);
}
