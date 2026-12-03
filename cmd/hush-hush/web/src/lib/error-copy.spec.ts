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
	it('says a refused escrow stored nothing, and what to do', () => {
		const message = registrationErrorMessage(new ApiError(409, 'conflict'));

		expect(message).toMatch(/wasn't saved/);
		expect(message).toMatch(/log in with an existing passkey/i);
		expect(message).toMatch(/settings/i);
	});

	it('says anything else failed', () => {
		for (const err of [new ApiError(401, 'no'), new Error('cancelled')]) {
			expect(registrationErrorMessage(err)).toMatch(/^Registration failed/);
		}
	});
});
