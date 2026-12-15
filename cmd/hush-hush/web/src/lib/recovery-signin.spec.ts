import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	generateRecoveryPhrase,
	recoveryVerifier,
	wrapIdentityWithRecoveryPhrase,
} from './identity';

const { beginRecovery, proveRecovery, completeRecovery } = vi.hoisted(() => ({
	beginRecovery: vi.fn(),
	proveRecovery: vi.fn(),
	completeRecovery: vi.fn(),
}));
const { startRegistration } = vi.hoisted(() => ({
	startRegistration: vi.fn(),
}));

vi.mock('@simplewebauthn/browser', () => ({ startRegistration }));
vi.mock('./api', () => ({
	beginRecovery,
	proveRecovery,
	completeRecovery,
	listCredentials: vi.fn().mockResolvedValue([]),
}));

const IDENTITY = 'AGE-SECRET-KEY-1RECOVERYTESTVECTOR';
const lp = (...parts: Uint8Array[]) =>
	new Uint8Array(
		parts.flatMap((part) => [
			...new Uint8Array(new Uint32Array([part.length]).buffer).reverse(),
			...part,
		]),
	);
const text = (value: string) => new TextEncoder().encode(value);
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (value: string) =>
	Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

let oldPhrase: string;

beforeEach(async () => {
	vi.clearAllMocks();
	oldPhrase = generateRecoveryPhrase();
	const id = crypto.getRandomValues(new Uint8Array(48));
	const challenge = crypto.getRandomValues(new Uint8Array(32));
	beginRecovery.mockResolvedValue({ id: b64(id), challenge: b64(challenge) });
	proveRecovery.mockResolvedValue({
		ceremony_id: 'ceremony-1',
		options: { publicKey: { challenge: 'new-passkey-challenge' } },
		recovery_wrapped_identity: await wrapIdentityWithRecoveryPhrase(
			IDENTITY,
			oldPhrase,
		),
	});
	startRegistration.mockResolvedValue({
		id: 'new-cred',
		clientExtensionResults: {},
	});
	completeRecovery.mockResolvedValue(undefined);
});

describe('proveRecoveryPhrase', () => {
	it('signs the id and challenge with the key made from the phrase', async () => {
		const { proveRecoveryPhrase } = await import('./recovery-signin');
		await proveRecoveryPhrase(oldPhrase);

		const begun = await beginRecovery.mock.results[0].value;
		const [{ id, signature }] = proveRecovery.mock.calls[0];
		const message = lp(
			text('recover-prove-v1'),
			fromB64(begun.id),
			fromB64(begun.challenge),
		);
		expect(id).toBe(begun.id);
		expect(
			ed25519.verify(
				fromB64(signature),
				message,
				fromB64(recoveryVerifier(oldPhrase)),
			),
		).toBe(true);
	});

	it('opens the identity with the phrase before going on', async () => {
		const { proveRecoveryPhrase } = await import('./recovery-signin');
		const proved = await proveRecoveryPhrase(oldPhrase);

		expect(proved.identity).toBe(IDENTITY);
	});

	it('refuses a wrapped identity the phrase does not open', async () => {
		proveRecovery.mockResolvedValue({
			ceremony_id: 'c',
			options: { publicKey: {} },
			recovery_wrapped_identity: await wrapIdentityWithRecoveryPhrase(
				IDENTITY,
				generateRecoveryPhrase(),
			),
		});
		const { proveRecoveryPhrase } = await import('./recovery-signin');

		await expect(proveRecoveryPhrase(oldPhrase)).rejects.toThrow();
	});

	it('accepts the phrase in capitals with spare spaces', async () => {
		const { proveRecoveryPhrase } = await import('./recovery-signin');
		const messy = `  ${oldPhrase.toUpperCase().replaceAll(' ', '   ')} `;

		await expect(proveRecoveryPhrase(messy)).resolves.toBeDefined();
	});
});

describe('commitRecovery', () => {
	async function prepared() {
		const { proveRecoveryPhrase, createRecoveryPasskey } = await import(
			'./recovery-signin'
		);
		const proved = await proveRecoveryPhrase(oldPhrase);
		const passkey = await createRecoveryPasskey(proved);

		return { proved, passkey };
	}

	it('sends nothing to complete until the last step', async () => {
		await prepared();

		expect(completeRecovery).not.toHaveBeenCalled();
	});

	it('makes a new phrase that opens the same identity', async () => {
		const { passkey } = await prepared();
		const { unwrapIdentityWithRecoveryPhrase } = await import('./identity');

		expect(
			await unwrapIdentityWithRecoveryPhrase(
				passkey.recoveryWrappedIdentity,
				passkey.newPhrase,
			),
		).toBe(IDENTITY);
	});

	it('signs the finish with the old and the new verifier', async () => {
		const { proved, passkey } = await prepared();
		const { commitRecovery } = await import('./recovery-signin');
		await commitRecovery(proved, passkey, oldPhrase);

		const [body] = completeRecovery.mock.calls[0];
		const fields = sha256(
			lp(
				text(body.wrapped_identity ?? ''),
				text(body.recovery_wrapped_identity),
				text(body.recovery_verifier),
			),
		);
		const message = (label: string) =>
			lp(text(label), text('ceremony-1'), fields);
		expect(
			ed25519.verify(
				fromB64(body.old_signature),
				message('recover-complete-v1'),
				fromB64(recoveryVerifier(oldPhrase)),
			),
		).toBe(true);
		expect(
			ed25519.verify(
				fromB64(body.new_signature),
				message('recover-complete-new-v1'),
				fromB64(body.recovery_verifier),
			),
		).toBe(true);
	});

	it('sends the new phrase verifier, not the old one', async () => {
		const { proved, passkey } = await prepared();
		const { commitRecovery } = await import('./recovery-signin');
		await commitRecovery(proved, passkey, oldPhrase);

		const [body] = completeRecovery.mock.calls[0];
		expect(body.recovery_verifier).toBe(recoveryVerifier(passkey.newPhrase));
	});
});
