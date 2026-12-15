import { listConsumerTokens, listCredentials, listTokens } from '#lib/api.js';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ depends, parent, untrack }) => {
	// The (app) layout's sign-in check has to pass before anything is asked for.
	// Untracked: Sign out reruns that check, and must not rerun this with it.
	await untrack(() => parent());
	depends('app:settings');

	const [credentials, tokens, consumerTokens] = await Promise.all([
		listCredentials(),
		listTokens(),
		listConsumerTokens(),
	]);

	return { credentials, tokens, consumerTokens };
};
