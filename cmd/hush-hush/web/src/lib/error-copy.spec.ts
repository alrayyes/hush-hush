import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from './api';
import {
	errorCopy,
	loginErrorMessage,
	recoveryErrorMessage,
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

describe('recoveryErrorMessage', () => {
	const refused = new ApiError(401, 'no');

	it('does not say which part of the phrase was wrong', () => {
		expect(recoveryErrorMessage(refused, 'phrase')).toBe(
			"That phrase didn't work. Check every word and try again.",
		);
	});

	it('says nothing changed when the ceremony ran out', () => {
		expect(recoveryErrorMessage(refused, 'finish')).toBe(
			"This took too long, so nothing changed. Your old phrase still works, and the new one doesn't. Start again.",
		);
	});

	it('says to wait when the server rate limits', () => {
		expect(recoveryErrorMessage(new ApiError(429, 'slow'), 'phrase')).toBe(
			'Too many tries. Wait a while, then try again.',
		);
	});

	it('says the server could not be reached', () => {
		expect(recoveryErrorMessage(new NetworkError('offline'), 'finish')).toMatch(
			/reach the server/i,
		);
	});

	it('says a closed passkey prompt was closed', () => {
		const closed = new DOMException('dismissed', 'NotAllowedError');

		expect(recoveryErrorMessage(closed, 'passkey')).toMatch(/closed/i);
	});

	it('reads a phrase that does not open the identity as a wrong phrase', () => {
		expect(recoveryErrorMessage(new Error('bad'), 'phrase')).toMatch(
			/phrase didn't work/,
		);
	});

	it('does not blame the phrase for a server fault', () => {
		expect(recoveryErrorMessage(new ApiError(500, 'down'), 'phrase')).toBe(
			"That didn't work. Try again in a moment.",
		);
	});

	it('says anything else failed, without the error text', () => {
		expect(
			recoveryErrorMessage(new Error('boom: secret'), 'finish'),
		).not.toMatch(/boom/);
	});
});
