import { ApiError, NetworkError } from './api';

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

// What the sign-in page says when registering the first passkey fails. A 409 is
// the server refusing a second escrowed identity. What to do about it depends
// on whether there's a passkey to sign in with.
export function registrationErrorMessage(
	err: unknown,
	hasPasskey: boolean | undefined,
): string {
	if (!(err instanceof ApiError && err.status === 409)) {
		return 'Registration failed. If an account already exists, sign in with an existing passkey instead.';
	}

	const refused =
		"Your passkey wasn't saved: this server already holds a recovery identity.";

	return hasPasskey === false
		? `${refused} It has no passkey, so see "Starting over without a passkey" in the README.`
		: `${refused} Sign in with an existing passkey, then add this one from Settings.`;
}

// What the sign-in page says when a sign-in fails. Each cause gets its own
// sentence, so the visitor knows whether to retry, switch passkey or check
// the connection. The server's own message is never shown. `passkeysSupported`
// defaults to what this browser reports, and is a parameter so a test can
// stand in for a browser without WebAuthn.
export function loginErrorMessage(
	err: unknown,
	passkeysSupported: boolean = typeof PublicKeyCredential !== 'undefined',
): string {
	if (!passkeysSupported) {
		return "This browser doesn't support passkeys. Try a recent version of Safari, Chrome, Edge or Firefox.";
	}

	if (err instanceof Error && err.name === 'NotAllowedError') {
		return 'The passkey prompt was closed before it finished. Try again and choose a passkey.';
	}

	if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
		return "The server didn't accept that passkey. Use a passkey registered to this account.";
	}

	if (err instanceof NetworkError) {
		return "Couldn't reach the server. Check your connection and try again.";
	}

	return "Couldn't sign in. Try again in a moment.";
}

export type RecoveryStage = 'phrase' | 'passkey' | 'finish';

// What the recovery screen says when a step fails. The server answers every
// refused proof with one 401, so the words never say which part was wrong. A
// 401 on the last step means the 30 minutes ran out, and nothing was changed.
export function recoveryErrorMessage(
	err: unknown,
	stage: RecoveryStage,
): string {
	if (err instanceof ApiError && err.status === 429) {
		return 'Too many tries. Wait a while, then try again.';
	}

	if (err instanceof ApiError && err.status === 401) {
		return stage === 'finish'
			? "This took too long, so nothing changed. Your old phrase still works, and the new one doesn't. Start again."
			: "That phrase didn't work. Check every word and try again.";
	}

	if (err instanceof Error && err.name === 'NotAllowedError') {
		return 'The passkey prompt was closed before it finished. Try again and choose a passkey.';
	}

	if (err instanceof NetworkError) {
		return "Couldn't reach the server. Check your connection and try again.";
	}

	// A phrase that signs but doesn't open the identity fails here, not on the
	// server, and reads the same to the visitor.
	if (stage === 'phrase' && !(err instanceof ApiError)) {
		return "That phrase didn't work. Check every word and try again.";
	}

	return "That didn't work. Try again in a moment.";
}
