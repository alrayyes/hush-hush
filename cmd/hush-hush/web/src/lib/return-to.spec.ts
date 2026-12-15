import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	clearDestination,
	destinationLabel,
	rememberDestination,
	takeDestination,
} from './return-to';

// The node project has no sessionStorage, so a Map stands in for it.
beforeEach(() => {
	const store = new Map<string, string>();
	vi.stubGlobal('sessionStorage', {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => void store.set(k, v),
		removeItem: (k: string) => void store.delete(k),
	});
});

describe('return-to', () => {
	it('hands back a remembered app path once', () => {
		rememberDestination('/settings');

		expect(takeDestination()).toBe('/settings');
		expect(takeDestination()).toBe('/');
	});

	it('keeps the query of a known path', () => {
		rememberDestination('/audit-log?page=2');

		expect(takeDestination()).toBe('/audit-log?page=2');
	});

	it('names the destination for the sign-in message', () => {
		rememberDestination('/settings');

		expect(destinationLabel()).toBe('Settings');
	});

	it('has no label when nothing is stored', () => {
		expect(destinationLabel()).toBeNull();
	});

	it('forgets the destination on clear', () => {
		rememberDestination('/consumers');
		clearDestination();

		expect(takeDestination()).toBe('/');
	});

	it.each([
		['//evil.example'],
		['https://evil.example'],
		['javascript:alert(1)'],
		['/unknown'],
		['/settings/../../evil'],
		['\\\\evil.example'],
		['/login'],
	])('refuses %s', (bad) => {
		rememberDestination(bad);

		expect(takeDestination()).toBe('/');
		expect(destinationLabel()).toBeNull();
	});

	it('refuses a value planted straight in sessionStorage', () => {
		sessionStorage.setItem('hush-hush:return-to', '//evil.example');

		expect(takeDestination()).toBe('/');
	});

	it('remembers one secret page and calls it the secret', () => {
		rememberDestination('/secrets/abc.def');

		expect(destinationLabel()).toBe('the secret');
	});

	it.each(['/secrets/a/b', '/secrets/', '/secrets/..'])(
		'refuses %s',
		(path) => {
			rememberDestination(path);

			expect(takeDestination()).toBe('/');
		},
	);
});
