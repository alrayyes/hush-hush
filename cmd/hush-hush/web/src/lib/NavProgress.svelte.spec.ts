import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import NavProgress from './NavProgress.svelte';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const bar = () => document.querySelector('[role="progressbar"]');

test('the bar waits 300 ms, then stays until the navigation ends', async () => {
	const screen = await render(NavProgress, { active: true });

	await vi.advanceTimersByTimeAsync(299);
	expect(bar()).toBeNull();

	await vi.advanceTimersByTimeAsync(1);
	expect(bar()?.getAttribute('aria-label')).toBe('Loading page');

	await screen.rerender({ active: false });
	expect(bar()).toBeNull();
});

test('a navigation that ends first shows no bar', async () => {
	const screen = await render(NavProgress, { active: true });
	await vi.advanceTimersByTimeAsync(200);
	await screen.rerender({ active: false });
	await vi.advanceTimersByTimeAsync(500);

	expect(bar()).toBeNull();
});
