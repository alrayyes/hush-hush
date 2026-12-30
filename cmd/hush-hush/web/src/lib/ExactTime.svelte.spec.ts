import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { formatExact } from './datetime';
import ExactTime from './ExactTime.svelte';

const ISO = '2026-12-30T09:00:00Z';

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
	vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('ExactTime', () => {
	it('shows how long ago inside a time element, the exact time on demand', async () => {
		const screen = await render(ExactTime, { iso: ISO });
		const button = screen.getByRole('button', {
			name: '3h ago, show exact time',
		});

		expect(screen.container.querySelector('time')?.dateTime).toBe(ISO);
		await expect.element(button).toHaveAttribute('aria-expanded', 'false');
		await expect
			.element(screen.getByText(formatExact(ISO)))
			.not.toBeInTheDocument();

		await button.click();
		await expect.element(screen.getByText(formatExact(ISO))).toBeVisible();
		await expect.element(button).toHaveAttribute('aria-expanded', 'true');

		await button.click();
		await expect
			.element(screen.getByText(formatExact(ISO)))
			.not.toBeInTheDocument();
	});

	it.each(['{Enter}', ' '])(
		'opens from the keyboard with "%s"',
		async (key) => {
			const screen = await render(ExactTime, { iso: ISO });

			await userEvent.tab();
			await userEvent.keyboard(key);

			await expect.element(screen.getByText(formatExact(ISO))).toBeVisible();
		},
	);

	it('moves on while the page stays open', async () => {
		const screen = await render(ExactTime, { iso: ISO });
		await expect.element(screen.getByText('3h ago')).toBeVisible();

		vi.advanceTimersByTime(60 * 60_000);

		await expect.element(screen.getByText('4h ago')).toBeVisible();
	});

	it('keeps a date as a date when asked for one', async () => {
		const screen = await render(ExactTime, {
			iso: '2027-03-12T09:00:00Z',
			as: 'date',
		});

		await expect
			.element(
				screen.getByRole('button', { name: 'Mar 12, 2027, show exact time' }),
			)
			.toBeVisible();
	});
});
