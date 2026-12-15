import { redirect } from '@sveltejs/kit';
import { checkSession } from '#lib/api.js';
import { rememberDestination } from '#lib/return-to.js';
import type { LayoutLoad } from './$types';

// web-ui/spec.md's "Unauthenticated access is blocked" requirement: every
// page under this route group needs a valid session, and a visitor
// without one is redirected to /login rather than shown anything. /login
// itself lives outside this group (a sibling of it, not a child), so it
// never runs this check and can't redirect-loop against itself.
//
// SvelteKit runs this load and the page's own side by side, so the redirect
// alone doesn't stop the page's requests. Each page load under this group
// starts with `await parent()`, which waits for this check and takes its
// redirect, so "no secret or token data is fetched" holds (#1316).
export const load: LayoutLoad = async ({ url }) => {
	const authenticated = await checkSession();

	if (!authenticated) {
		// Where they were headed, so sign-in can send them back (#1341).
		rememberDestination(url.pathname + url.search);
		redirect(303, '/login');
	}
};
