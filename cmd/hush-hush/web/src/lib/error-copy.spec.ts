import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from './api';
import {
	errorCopy,
	loginErrorMessage,
	registrationErrorMessage,
} from './error-copy';

describe('errorCopy', () => {
	it('says a 404 is a missing page', () => {
		expect(errorCopy(404).title).toBe('Page not found');
	});

	it('says anything else went wrong, without blaming the visitor', () => {
		for (const status of [400, 500, 502, 503]) {
			const { title, message } = errorCopy(status);

			expect(title).toBe('Something went wrong');
			expect(message).not.toMatch(/stack|trace|exception/i);
		}
	});
});

describe('registrationErrorMessage', () => {
	const refused = new ApiError(409, 'conflict');

	it('says a refused escrow stored nothing, and what to do', () => {
		const message = registrationErrorMessage(refused, true);

		expect(message).toMatch(/wasn't saved/);
		expect(message).toMatch(/sign in with an existing passkey/i);
		expect(message).toMatch(/settings/i);
	});

	it('points to the README when there is no passkey to sign in with', () => {
		const message = registrationErrorMessage(refused, false);

		expect(message).toMatch(/wasn't saved/);
		expect(message).toMatch(/README/);
		expect(message).not.toMatch(/sign in/i);
	});

	it('says anything else failed', () => {
		for (const err of [new ApiError(401, 'no'), new Error('cancelled')]) {
			expect(registrationErrorMessage(err, true)).toMatch(
				/^Registration failed/,
			);
		}
	});
});

describe('loginErrorMessage', () => {
	const closed = new DOMException('dismissed', 'NotAllowedError');
	const messages = {
		closed: loginErrorMessage(closed, true),
		refused: loginErrorMessage(new ApiError(401, 'no'), true),
		offline: loginErrorMessage(new NetworkError('offline'), true),
		unsupported: loginErrorMessage(new Error('no webauthn'), false),
	};

	it('says a closed prompt was closed', () => {
		expect(messages.closed).toMatch(/closed/i);
	});

	it('says the server refused a passkey it did not recognise', () => {
		expect(messages.refused).toMatch(/didn't accept/i);
	});

	it('says the server could not be reached', () => {
		expect(messages.offline).toMatch(/reach the server/i);
	});

	it('says the browser has no passkey support', () => {
		expect(messages.unsupported).toMatch(/passkeys/i);
	});

	it('gives each failure its own sentence', () => {
		expect(new Set(Object.values(messages)).size).toBe(4);
	});

	it('never says "Login failed"', () => {
		for (const message of Object.values(messages)) {
			expect(message).not.toMatch(/login failed/i);
		}
	});
});

describe('loginErrorMessage fallback', () => {
	it('still gives a plain sentence for a failure it does not know', () => {
		expect(loginErrorMessage(new Error('odd'), true)).toMatch(/try again/i);
	});
});
