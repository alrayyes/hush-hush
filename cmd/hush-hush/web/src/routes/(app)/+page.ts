import type { ObjectMetadata } from '#lib/api.js';
import { getOwnerIdentity, listObjects } from '#lib/api.js';
import { parseObjectFilters, unionObjects } from '#lib/object-filters.js';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ depends, url, parent, untrack }) => {
	// The (app) layout's sign-in check has to pass before anything is asked for.
	// Untracked: Sign out reruns that check, and must not rerun this with it.
	await untrack(() => parent());
	// app:objects is invalidated after every create/edit/delete, so the
	// overview reflects the change immediately - web-ui/spec.md's
	// scenarios all say "afterward", never "after a reload".
	depends('app:objects');

	// The filters in the URL. Several consumers are several API calls (the
	// server filters on one), unioned here: an object matches when it is used
	// by any of them. The rest (creator, dates) filter the loaded list in the
	// page, since GET /objects has no query for them.
	const filters = parseObjectFilters(url.searchParams);
	const lists =
		filters.usedBy.length === 0
			? [listObjects()]
			: filters.usedBy.map((consumer) => listObjects(consumer));

	const matching = Promise.all(lists).then(unionObjects);
	// Every secret there is, for "4 of 77" and for how many variants each name
	// holds. Only a consumer filter narrows what was just read, so only it
	// needs a second read.
	const all = filters.usedBy.length === 0 ? matching : listObjects();

	const [objects, ownerPublicKey, everything] = await Promise.all([
		matching,
		getOwnerIdentity(),
		all,
	]);

	const siblings: { everything?: ObjectMetadata[] } =
		filters.usedBy.length > 0 ? { everything } : {};

	return {
		objects,
		total: everything.length,
		...siblings,
		filters,
		// Undefined until the account has completed a first registration -
		// the create/edit dialog's owner-recipient checkbox only renders
		// once this is set (tasks.md's 5.2).
		ownerPublicKey,
	};
};
