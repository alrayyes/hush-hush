// The Settings page shows one list at a time, and keeps which in the address, so
// a reload or a shared link opens the same tab.

export const SETTINGS_TABS = [
	{ id: 'passkeys', label: 'Passkeys' },
	{ id: 'recovery', label: 'Recovery' },
	{ id: 'tokens', label: 'Bearer tokens' },
	{ id: 'consumer-tokens', label: 'Consumer tokens' },
] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number]['id'];

// parseSettingsTab reads the tab. An address that names none shows Passkeys,
// unless it filters by consumer, which only the consumer tokens can answer.
export function parseSettingsTab(
	params: Pick<URLSearchParams, 'get'>,
): SettingsTab {
	const named = SETTINGS_TABS.find((tab) => tab.id === params.get('tab'));

	if (named) return named.id;

	if (!params.get('tab') && params.get('consumer')) return 'consumer-tokens';

	return 'passkeys';
}

// settingsTabHref is the address of a tab. Everything else in it stays: the
// consumer filter and each list's page. Passkeys is the default, so it is only
// named when something else would pick another tab.
export function settingsTabHref(
	current: Pick<URLSearchParams, 'toString'>,
	tab: SettingsTab,
): string {
	const params = new URLSearchParams(current.toString());
	params.delete('tab');

	if (parseSettingsTab(params) !== tab) params.set('tab', tab);

	const query = params.toString();

	return query === '' ? '/settings' : `/settings?${query}`;
}
