import { listConsumerTokens, listCredentials, listTokens } from '#lib/api.js';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ depends, parent }) => {
	// The (app) layout's sign-in check has to pass before anything is asked for.
	await parent();
	depends('app:settings');

	const [credentials, tokens, consumerTokens] = await Promise.all([
		listCredentials(),
		listTokens(),
		listConsumerTokens(),
	]);

	return { credentials, tokens, consumerTokens };
};
