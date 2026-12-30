import { createSubscriber } from 'svelte/reactivity';

// One clock for every relative time on the page, so "3m ago" doesn't stay
// that way in a tab left open. It only ticks while something is reading it.
const subscribe = createSubscriber((update) => {
	const timer = setInterval(update, 60_000);

	return () => clearInterval(timer);
});

export function now(): Date {
	subscribe();

	return new Date();
}
