import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	unwrapIdentityWithPrf,
	unwrapIdentityWithRecoveryPhrase,
	wrapIdentityWithPrf,
} from './identity';

// go-webauthn's BeginRegistration/BeginLogin return the full
// CredentialCreation/CredentialAssertion struct - {"publicKey": {...}} -
// the exact shape navigator.credentials.create()/get() take
// (api/openapi.yaml's RegistrationOptions/LoginOptions description).
// @simplewebauthn/browser's startRegistration/startAuthentication instead
// want just the inner PublicKeyCredentialCreationOptionsJSON/
// PublicKeyCredentialRequestOptionsJSON, unwrapped. Declared inside
// vi.hoisted alongside the mocks that reference them - vi.mock/vi.hoisted
// bodies are hoisted above ordinary top-level declarations, so a plain
// `const` referenced from inside one would throw a TDZ error.
const {
	beginRegistrationResponse,
	beginLoginResponse,
	getAuthStatus,
	beginRegistration,
	finishRegistration,
	listCredentials,
	beginLogin,
	finishLogin,
	beginPhraseReplacement,
	putRecoveryPhrase,
	getRecoveryStatus,
} = vi.hoisted(() => {
	const beginRegistrationResponse = {
		publicKey: { challenge: 'reg-challenge', rp: { id: 'example.test' } },
	};
	const beginLoginResponse = {
		publicKey: { challenge: 'login-challenge', rpId: 'example.test' },
	};

	return {
		beginRegistrationResponse,
		beginLoginResponse,
		getAuthStatus: vi.fn(),
		beginRegistration: vi.fn().mockResolvedValue(beginRegistrationResponse),
		finishRegistration: vi.fn().mockResolvedValue(undefined),
		listCredentials: vi.fn().mockResolvedValue([]),
		beginLogin: vi.fn().mockResolvedValue(beginLoginResponse),
		finishLogin: vi.fn().mockResolvedValue(undefined),
		beginPhraseReplacement: vi.fn(),
		putRecoveryPhrase: vi.fn().mockResolvedValue(undefined),
		getRecoveryStatus: vi.fn().mockResolvedValue({ hasIdentity: true }),
	};
});

const { startRegistration, startAuthentication } = vi.hoisted(() => ({
	startRegistration: vi.fn(),
	startAuthentication: vi.fn().mockResolvedValue({ id: 'existing-cred' }),
}));

vi.mock('@simplewebauthn/browser', () => ({
	startRegistration,
	startAuthentication,
}));

// identity.ts's own recoverEscrowedIdentity imports listCredentials from
// this same module - mocking it once here covers both auth.ts's direct
// calls and identity.ts's.
vi.mock('./api', () => ({
	getAuthStatus,
	beginRegistration,
	finishRegistration,
	listCredentials,
	beginLogin,
	finishLogin,
	beginPhraseReplacement,
	putRecoveryPhrase,
	getRecoveryStatus,
}));

afterEach(() => {
	vi.unstubAllGlobals();
	startRegistration.mockReset();
	finishRegistration.mockClear();
	listCredentials.mockReset().mockResolvedValue([]);
});

describe('login', () => {
	it('unwraps the publicKey field before handing it to startAuthentication', async () => {
		const { login } = await import('./auth');

		await login();

		expect(startAuthentication).toHaveBeenCalledWith({
			optionsJSON: beginLoginResponse.publicKey,
		});
	});
});

// clientExtensionResults shapes a real browser's create() call hands back
// from getClientExtensionResults() - specs/users/spec.md's "PRF support
// is detected at registration" requirement is about telling these two
// apart, not about any particular authenticator vendor's quirks. create()
// only ever reports "enabled" (the app requests the bare support probe,
// never eval, at registration - identity.ts's prfSupportProbeExtension) -
// a real derived secret only ever comes from a separate, purely local
// assertion this app runs afterward, stubbed below via
// navigator.credentials.get.
const prfCapableExtensionResults = { prf: { enabled: true } };
const nonPrfExtensionResults = {};

// stubPrfAssertion makes the next local navigator.credentials.get call -
// identity.ts's evaluatePrfSecret, which never goes through
// @simplewebauthn/browser or a server ceremony - resolve with secret as
// this call's derived PRF output. Each call in the queue serves one
// evaluatePrfSecret invocation, in the order auth.ts makes them.
function stubPrfAssertion(...secrets: Uint8Array[]) {
	const get = vi.fn();
	for (const secret of secrets) {
		get.mockResolvedValueOnce({
			getClientExtensionResults: () => ({
				prf: { results: { first: secret.buffer } },
			}),
		});
	}

	vi.stubGlobal('navigator', { credentials: { get } });
}

describe('registerPasskey', () => {
	// The server only lets a passkey be added within a couple of minutes of
	// a passkey login, so adding another one starts with a tap. The first-ever
	// registration has no passkey to tap.
	it('on a later registration, signs in with a passkey before it begins', async () => {
		getAuthStatus.mockResolvedValue(true);
		finishLogin.mockClear();
		beginRegistration.mockClear();
		startRegistration.mockResolvedValue({
			id: 'new-cred',
			clientExtensionResults: nonPrfExtensionResults,
		});

		const { registerPasskey } = await import('./auth');
		await registerPasskey();

		expect(finishLogin.mock.invocationCallOrder[0]).toBeLessThan(
			beginRegistration.mock.invocationCallOrder[0],
		);
	});

	it('on a first-ever registration, does not ask for a passkey tap first', async () => {
		getAuthStatus.mockResolvedValue(false);
		finishLogin.mockClear();
		startRegistration.mockResolvedValue({
			id: 'new-cred',
			clientExtensionResults: nonPrfExtensionResults,
		});

		const { registerPasskey } = await import('./auth');
		await registerPasskey();

		expect(finishLogin).not.toHaveBeenCalled();
	});

	it('unwraps the publicKey field before handing it to startRegistration', async () => {
		getAuthStatus.mockResolvedValue(true);
		startRegistration.mockResolvedValue({
			id: 'new-cred',
			clientExtensionResults: nonPrfExtensionResults,
		});

		const { registerPasskey } = await import('./auth');
		await registerPasskey();

		expect(startRegistration).toHaveBeenCalledWith({
			optionsJSON: expect.objectContaining(beginRegistrationResponse.publicKey),
		});
	});

	// tasks.md 3.1: every registration requests the bare "prf":{} support
	// probe - matching internal/api/register.go's own server-side
	// webauthn.WithExtensionPRFSupport(), which is why this can't also ask
	// for eval here (go-webauthn's own registration verification rejects a
	// "prf" client extension output the registration options never asked
	// for) - covered together with the non-PRF case below so the same test
	// file proves the detection tells the two apart, not just that one of
	// them works.
	it('requests the bare prf support probe at registration', async () => {
		getAuthStatus.mockResolvedValue(true);
		startRegistration.mockResolvedValue({
			id: 'new-cred',
			clientExtensionResults: nonPrfExtensionResults,
		});

		const { registerPasskey } = await import('./auth');
		await registerPasskey();

		const [{ optionsJSON }] = startRegistration.mock.calls[0];
		expect(optionsJSON.extensions.prf).toEqual({});
	});

	// tasks.md 3.2/3.3: the first-ever registration (no account yet)
	// generates the escrowed identity and its one-time recovery phrase,
	// wraps the identity with the recovery phrase unconditionally, and -
	// since this simulated authenticator reports PRF support - also wraps
	// it with the credential's own PRF secret.
	it('on a first-ever registration with a PRF-capable authenticator, generates the identity, shows the recovery phrase once, and wraps a copy for the credential', async () => {
		getAuthStatus.mockResolvedValue(false);
		const prfSecret = crypto.getRandomValues(new Uint8Array(32));
		startRegistration.mockResolvedValue({
			id: 'new-cred',
			clientExtensionResults: prfCapableExtensionResults,
		});
		stubPrfAssertion(prfSecret);

		const { registerPasskey } = await import('./auth');
		const result = await registerPasskey();

		// The recovery phrase is returned exactly once, to the caller that
		// drives the UI - never persisted or requested back from anywhere
		// (specs/users/spec.md's "Recovery phrase shown once at setup"
		// scenario).
		expect(result.recoveryPhrase).toBeTruthy();
		expect(result.recoveryPhrase?.split(' ')).toHaveLength(12);

		expect(finishRegistration).toHaveBeenCalledTimes(1);
		const [, , escrow] = finishRegistration.mock.calls[0];
		expect(escrow.public_key).toMatch(/^age1/);
		expect(escrow.recovery_wrapped_identity).toBeTruthy();
		expect(escrow.wrapped_identity).toBeTruthy();

		// The wrapped copy actually unwraps back to an age identity with
		// this same PRF secret - proof this isn't just any string, but a
		// real wrap of the real generated identity.
		const recovered = await unwrapIdentityWithPrf(
			escrow.wrapped_identity,
			prfSecret,
		);
		expect(recovered).toMatch(/^AGE-SECRET-KEY-1/);
	});

	// ADR 44: the recovery verifier is a public key derived from the phrase, and
	// the first registration carries a signature from it over that registration's
	// challenge and the three fields stored with it. The server checks the
	// signature before it keeps the verifier, so a verifier nobody can sign for is
	// never stored. The message layout below is internal/api/recoverysig.go's
	// escrowMessage: a length prefix is four bytes big-endian.
	it('on a first-ever registration, signs the registration with a key derived from the recovery phrase', async () => {
		getAuthStatus.mockResolvedValue(false);
		startRegistration.mockResolvedValue({
			id: 'new-cred',
			clientExtensionResults: nonPrfExtensionResults,
		});

		const { registerPasskey } = await import('./auth');
		await registerPasskey();

		const [, , escrow] = finishRegistration.mock.calls[0];
		const lp = (...parts: Uint8Array[]) =>
			new Uint8Array(
				parts.flatMap((part) => [
					...new Uint8Array(new Uint32Array([part.length]).buffer).reverse(),
					...part,
				]),
			);
		const text = (value: string) => new TextEncoder().encode(value);
		const message = lp(
			text('register-escrow-v1'),
			text(beginRegistrationResponse.publicKey.challenge),
			sha256(
				lp(
					text(escrow.public_key),
					text(escrow.recovery_wrapped_identity),
					text(escrow.recovery_verifier),
				),
			),
		);
		const fromBase64 = (value: string) =>
			Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

		expect(
			ed25519.verify(
				fromBase64(escrow.recovery_signature),
				message,
				fromBase64(escrow.recovery_verifier),
			),
		).toBe(true);
	});

	// tasks.md 3.1/3.3 and specs/users/spec.md's "Authenticator without PRF
	// support registers without wrapping" scenario: the identity and
	// recovery phrase are still generated (the recovery phrase is
	// unconditional, design.md's own decision), but no wrapped_identity is
	// sent for this credential.
	it('on a first-ever registration with a non-PRF authenticator, still generates the identity and recovery phrase but sends no wrapped copy', async () => {
		getAuthStatus.mockResolvedValue(false);
		startRegistration.mockResolvedValue({
			id: 'new-cred',
			clientExtensionResults: nonPrfExtensionResults,
		});

		const { registerPasskey } = await import('./auth');
		const result = await registerPasskey();

		expect(result.recoveryPhrase?.split(' ')).toHaveLength(12);

		const [, , escrow] = finishRegistration.mock.calls[0];
		expect(escrow.public_key).toMatch(/^age1/);
		expect(escrow.recovery_wrapped_identity).toBeTruthy();
		expect(escrow.wrapped_identity).toBeUndefined();
	});

	// specs/users/spec.md's "Registering a second PRF-capable passkey
	// wraps a second copy" scenario, end to end on the client: adding a
	// second passkey to an already-bootstrapped account never resends
	// public_key/recovery_wrapped_identity (the identity was already
	// escrowed), recovers the identity locally through the first
	// credential's own wrapped copy and PRF secret, and wraps a fresh,
	// independent copy for the new credential.
	it('on a later registration with a PRF-capable authenticator, recovers the existing identity and wraps a fresh copy for the new credential', async () => {
		getAuthStatus.mockResolvedValue(true);

		const firstCredentialSecret = crypto.getRandomValues(new Uint8Array(32));
		const existingIdentity = 'AGE-SECRET-KEY-1EXISTINGTESTVECTOR';
		const existingWrapped = await wrapIdentityWithPrf(
			existingIdentity,
			firstCredentialSecret,
		);

		listCredentials.mockResolvedValue([
			{
				id: 'first-cred',
				created_at: '2026-01-01T00:00:00Z',
				wrapped_identity: existingWrapped,
			},
		]);

		const secondCredentialSecret = crypto.getRandomValues(new Uint8Array(32));
		// auth.ts's own call order: first evaluatePrfSecret is for the
		// just-created second credential itself, second is
		// recoverEscrowedIdentity's own call against the first credential.
		stubPrfAssertion(secondCredentialSecret, firstCredentialSecret);

		startRegistration.mockResolvedValue({
			id: 'second-cred',
			clientExtensionResults: prfCapableExtensionResults,
		});

		const { registerPasskey } = await import('./auth');
		const result = await registerPasskey();

		expect(result.recoveryPhrase).toBeUndefined();

		const [, , escrow] = finishRegistration.mock.calls[0];
		expect(escrow.public_key).toBeUndefined();
		expect(escrow.recovery_wrapped_identity).toBeUndefined();
		expect(escrow.wrapped_identity).toBeTruthy();
		expect(escrow.wrapped_identity).not.toEqual(existingWrapped);

		const recovered = await unwrapIdentityWithPrf(
			escrow.wrapped_identity,
			secondCredentialSecret,
		);
		expect(recovered).toBe(existingIdentity);
	});

	// No existing credential this browser can recover the identity from
	// (every one is non-PRF, or the local assertion is cancelled) - the
	// new credential still registers, just without a wrapped copy, same
	// as a non-PRF credential.
	it('on a later registration, registers without a wrapped copy when the existing identity cannot be recovered locally', async () => {
		getAuthStatus.mockResolvedValue(true);
		listCredentials.mockResolvedValue([
			{ id: 'first-cred', created_at: '2026-01-01T00:00:00Z' },
		]);

		const secondCredentialSecret = crypto.getRandomValues(new Uint8Array(32));
		// Only ever called once - the new credential's own eval;
		// recoverEscrowedIdentity never calls it again since the one
		// existing credential has no wrapped_identity to recover.
		stubPrfAssertion(secondCredentialSecret);

		startRegistration.mockResolvedValue({
			id: 'second-cred',
			clientExtensionResults: prfCapableExtensionResults,
		});

		const { registerPasskey } = await import('./auth');
		const result = await registerPasskey();

		expect(result.recoveryPhrase).toBeUndefined();
		const [, , escrow] = finishRegistration.mock.calls[0];
		expect(escrow.wrapped_identity).toBeUndefined();
		expect(escrow.public_key).toBeUndefined();
	});
});

// ADR 44, "Replacing the phrase while signed in": a new phrase replaces the old
// one only through the owner's passkey and a signature from the new phrase's
// own key, so the browser has to open the identity, wrap it again, and prove it
// holds the new phrase.
describe('replaceRecoveryPhrase', () => {
	const lp = (...parts: Uint8Array[]) =>
		new Uint8Array(
			parts.flatMap((part) => [
				...new Uint8Array(new Uint32Array([part.length]).buffer).reverse(),
				...part,
			]),
		);
	const text = (value: string) => new TextEncoder().encode(value);
	const fromBase64 = (value: string) =>
		Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

	async function stubExistingIdentity(identity: string) {
		const secret = crypto.getRandomValues(new Uint8Array(32));
		listCredentials.mockResolvedValue([
			{
				id: 'first-cred',
				created_at: '2026-01-01T00:00:00Z',
				wrapped_identity: await wrapIdentityWithPrf(identity, secret),
			},
		]);
		stubPrfAssertion(secret);
	}

	it('returns a new phrase whose wrapped copy opens to the same identity', async () => {
		const identity = 'AGE-SECRET-KEY-1EXISTINGTESTVECTOR';
		await stubExistingIdentity(identity);
		const nonce = crypto.getRandomValues(new Uint8Array(16));
		beginPhraseReplacement.mockResolvedValue({
			nonce: btoa(String.fromCharCode(...nonce)),
			options: { publicKey: { challenge: 'phrase-challenge' } },
		});
		startAuthentication.mockResolvedValue({ id: 'first-cred' });

		const { replaceRecoveryPhrase } = await import('./auth');
		const phrase = await replaceRecoveryPhrase();

		const [{ recovery_wrapped_identity }] = putRecoveryPhrase.mock.calls[0];
		expect(phrase.split(' ')).toHaveLength(12);
		expect(
			await unwrapIdentityWithRecoveryPhrase(recovery_wrapped_identity, phrase),
		).toBe(identity);
	});

	it('signs the replacement with the verifier it announced', async () => {
		await stubExistingIdentity('AGE-SECRET-KEY-1EXISTINGTESTVECTOR');
		const nonce = crypto.getRandomValues(new Uint8Array(16));
		beginPhraseReplacement.mockResolvedValue({
			nonce: btoa(String.fromCharCode(...nonce)),
			options: { publicKey: { challenge: 'phrase-challenge' } },
		});

		const { replaceRecoveryPhrase } = await import('./auth');
		await replaceRecoveryPhrase();

		const [verifier] = beginPhraseReplacement.mock.calls.at(-1) ?? [];
		const [body] = putRecoveryPhrase.mock.calls.at(-1) ?? [];
		const message = lp(
			text('phrase-replace-v1'),
			nonce,
			sha256(
				lp(
					new Uint8Array(),
					new Uint8Array(),
					text(body.recovery_wrapped_identity),
				),
			),
		);
		expect(
			ed25519.verify(
				fromBase64(body.recovery_signature),
				message,
				fromBase64(verifier),
			),
		).toBe(true);
	});

	it('asks the passkey before it uploads anything', async () => {
		await stubExistingIdentity('AGE-SECRET-KEY-1EXISTINGTESTVECTOR');
		beginPhraseReplacement.mockResolvedValue({
			nonce: btoa(String.fromCharCode(...new Uint8Array(16))),
			options: { publicKey: { challenge: 'phrase-challenge' } },
		});
		startAuthentication.mockClear();
		putRecoveryPhrase.mockClear();

		const { replaceRecoveryPhrase } = await import('./auth');
		await replaceRecoveryPhrase();

		expect(startAuthentication).toHaveBeenCalledWith({
			optionsJSON: { challenge: 'phrase-challenge' },
		});
		expect(startAuthentication.mock.invocationCallOrder[0]).toBeLessThan(
			putRecoveryPhrase.mock.invocationCallOrder[0],
		);
	});

	it('uploads nothing when the passkey check is refused', async () => {
		await stubExistingIdentity('AGE-SECRET-KEY-1EXISTINGTESTVECTOR');
		beginPhraseReplacement.mockResolvedValue({
			nonce: btoa(String.fromCharCode(...new Uint8Array(16))),
			options: { publicKey: { challenge: 'phrase-challenge' } },
		});
		startAuthentication.mockRejectedValueOnce(new Error('cancelled'));
		putRecoveryPhrase.mockClear();

		const { replaceRecoveryPhrase } = await import('./auth');

		await expect(replaceRecoveryPhrase()).rejects.toThrow('cancelled');
		expect(putRecoveryPhrase).not.toHaveBeenCalled();
	});

	it('returns no phrase when the server refuses the replacement', async () => {
		await stubExistingIdentity('AGE-SECRET-KEY-1EXISTINGTESTVECTOR');
		beginPhraseReplacement.mockResolvedValue({
			nonce: btoa(String.fromCharCode(...new Uint8Array(16))),
			options: { publicKey: { challenge: 'phrase-challenge' } },
		});
		putRecoveryPhrase.mockRejectedValueOnce(new Error('refused'));

		const { replaceRecoveryPhrase } = await import('./auth');

		await expect(replaceRecoveryPhrase()).rejects.toThrow('refused');
	});

	describe('on an account with no identity', () => {
		beforeEach(() => {
			getRecoveryStatus.mockResolvedValue({ hasIdentity: false });
			beginPhraseReplacement.mockResolvedValue({
				nonce: btoa(String.fromCharCode(...new Uint8Array(16))),
				options: { publicKey: { challenge: 'phrase-challenge' } },
			});
			startAuthentication.mockResolvedValue({ id: 'first-cred' });
			putRecoveryPhrase.mockClear();
		});

		afterEach(() => {
			getRecoveryStatus.mockResolvedValue({ hasIdentity: true });
		});

		it('sends the public key of the identity it made', async () => {
			stubPrfAssertion();

			const { replaceRecoveryPhrase } = await import('./auth');
			await replaceRecoveryPhrase();

			const [body] = putRecoveryPhrase.mock.calls.at(-1) ?? [];
			expect(body.public_key).toMatch(/^age1/);
		});

		it('wraps the new identity under the new phrase', async () => {
			stubPrfAssertion();

			const { replaceRecoveryPhrase } = await import('./auth');
			const phrase = await replaceRecoveryPhrase();

			const [body] = putRecoveryPhrase.mock.calls.at(-1) ?? [];
			expect(
				await unwrapIdentityWithRecoveryPhrase(
					body.recovery_wrapped_identity,
					phrase,
				),
			).toMatch(/^AGE-SECRET-KEY-1/);
		});

		it('wraps the identity for the passkey that asserted when it has PRF', async () => {
			const secret = crypto.getRandomValues(new Uint8Array(32));
			stubPrfAssertion(secret);

			const { replaceRecoveryPhrase } = await import('./auth');
			const phrase = await replaceRecoveryPhrase();

			const [body] = putRecoveryPhrase.mock.calls.at(-1) ?? [];
			expect(await unwrapIdentityWithPrf(body.wrapped_identity, secret)).toBe(
				await unwrapIdentityWithRecoveryPhrase(
					body.recovery_wrapped_identity,
					phrase,
				),
			);
		});

		it('sends no passkey copy when the passkey has no PRF', async () => {
			stubPrfAssertion();

			const { replaceRecoveryPhrase } = await import('./auth');
			await replaceRecoveryPhrase();

			const [body] = putRecoveryPhrase.mock.calls.at(-1) ?? [];
			expect(body.wrapped_identity).toBeUndefined();
		});

		it('signs the public key and the passkey copy it sends', async () => {
			stubPrfAssertion(crypto.getRandomValues(new Uint8Array(32)));

			const { replaceRecoveryPhrase } = await import('./auth');
			await replaceRecoveryPhrase();

			const [verifier] = beginPhraseReplacement.mock.calls.at(-1) ?? [];
			const [body] = putRecoveryPhrase.mock.calls.at(-1) ?? [];
			const message = lp(
				text('phrase-replace-v1'),
				new Uint8Array(16),
				sha256(
					lp(
						text(body.public_key),
						text(body.wrapped_identity),
						text(body.recovery_wrapped_identity),
					),
				),
			);
			expect(
				ed25519.verify(
					fromBase64(body.recovery_signature),
					message,
					fromBase64(verifier),
				),
			).toBe(true);
		});
	});

	it('stops before it begins when no passkey can open the identity', async () => {
		listCredentials.mockResolvedValue([{ id: 'plain', created_at: 'x' }]);
		beginPhraseReplacement.mockClear();

		const { replaceRecoveryPhrase } = await import('./auth');

		await expect(replaceRecoveryPhrase()).rejects.toThrow(/passkey/i);
		expect(beginPhraseReplacement).not.toHaveBeenCalled();
	});
});
