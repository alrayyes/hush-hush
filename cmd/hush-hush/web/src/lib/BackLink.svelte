<script lang="ts">
import { afterNavigate } from '$app/navigation';
import { page } from '$app/state';

// #1337: the way out of the changelog, Disclaimer and Privacy pages. It
// names the app page the owner came from and goes back in history, so the
// tab, filters and scroll position survive. Opened directly there is no
// earlier page, so it falls back to a fixed one.
const names: Record<string, string> = {
	'/': 'Secrets',
	'/consumers': 'Consumers',
	'/audit-log': 'Audit log',
	'/settings': 'Settings',
	'/login': 'Sign in',
};

let cameFrom: string | null = $state(null);

afterNavigate((navigation) => {
	const path = navigation.from?.url.pathname;
	cameFrom = path && path in names ? path : null;
});

const fallback = $derived(
	page.data.authenticated
		? { href: '/', name: 'Secrets' }
		: { href: '/login', name: 'Sign in' },
);
const href = $derived(cameFrom ?? fallback.href);
const name = $derived(cameFrom ? names[cameFrom] : fallback.name);

function back(event: MouseEvent) {
	if (!cameFrom) return;

	event.preventDefault();
	history.back();
}
</script>

<a
	{href}
	onclick={back}
	class="inline-flex min-h-11 items-center text-sm underline compact:min-h-9"
	>← {name}</a
>
