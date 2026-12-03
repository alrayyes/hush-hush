import { ApiError } from './api';

// What an error page says: plain words, no internals. The status picks the
// wording; the server's own message is never shown, since an unexpected
// failure's message can carry detail a visitor shouldn't see.
export type ErrorCopy = { title: string; message: string };

export function errorCopy(status: number): ErrorCopy {
	if (status === 404) {
		return {
			title: 'Page not found',
			message:
				"We couldn't find that page. The link may be mistyped, or the page may have moved.",
		};
	}

	return {
		title: 'Something went wrong',
		message:
			'That did not work, and it was not something you did. Try again in a moment, or head back to where you were.',
	};
}

// What the login page says when registering the first passkey fails. A 409 is
// the server refusing a second escrowed identity. What to do about it depends
// on whether there's a passkey to log in with.
export function registrationErrorMessage(
	err: unknown,
	hasPasskey: boolean | undefined,
): string {
	if (!(err instanceof ApiError && err.status === 409)) {
		return 'Registration failed. If an account already exists, log in with an existing passkey instead.';
	}

	const refused =
		"Your passkey wasn't saved: this server already holds a recovery identity.";

	return hasPasskey === false
		? `${refused} It has no passkey, so see "Starting over without a passkey" in the README.`
		: `${refused} Log in with an existing passkey, then add this one from Settings.`;
}
