import { describe, expect, test } from 'vitest';
import { parseSettingsTab, settingsTabHref } from './settings-tabs.js';

const params = (query: string) => new URLSearchParams(query);

describe('parseSettingsTab', () => {
	test.each(['passkeys', 'recovery', 'tokens', 'consumer-tokens'] as const)(
		'reads %s from the address',
		(tab) => {
			expect(parseSettingsTab(params(`tab=${tab}`))).toBe(tab);
		},
	);

	test.each(['', 'tab=', 'tab=nonsense'])('"%s" selects Passkeys', (query) => {
		expect(parseSettingsTab(params(query))).toBe('passkeys');
	});

	// A consumer's token count has always linked to /settings?consumer=name.
	test('a consumer filter with no tab selects Consumer tokens', () => {
		expect(parseSettingsTab(params('consumer=homelab'))).toBe(
			'consumer-tokens',
		);
	});

	test('a tab in the address wins over a consumer filter', () => {
		expect(parseSettingsTab(params('consumer=homelab&tab=tokens'))).toBe(
			'tokens',
		);
	});
});

describe('settingsTabHref', () => {
	test('keeps everything else in the address', () => {
		expect(settingsTabHref(params('token_page=2'), 'consumer-tokens')).toBe(
			'/settings?token_page=2&tab=consumer-tokens',
		);
	});

	test('Passkeys needs no parameter', () => {
		expect(settingsTabHref(params('tab=tokens'), 'passkeys')).toBe('/settings');
	});

	test('Passkeys is named when a consumer filter would select another tab', () => {
		expect(settingsTabHref(params('consumer=homelab'), 'passkeys')).toBe(
			'/settings?consumer=homelab&tab=passkeys',
		);
	});
});
