import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { errorCopy, registrationErrorMessage } from './error-copy';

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
		expect(message).toMatch(/log in with an existing passkey/i);
		expect(message).toMatch(/settings/i);
	});

	it('points to the README when there is no passkey to log in with', () => {
		const message = registrationErrorMessage(refused, false);

		expect(message).toMatch(/wasn't saved/);
		expect(message).toMatch(/README/);
		expect(message).not.toMatch(/log in/i);
	});

	it('says anything else failed', () => {
		for (const err of [new ApiError(401, 'no'), new Error('cancelled')]) {
			expect(registrationErrorMessage(err, true)).toMatch(
				/^Registration failed/,
			);
		}
	});
});
