import {
	type PublicKeyCredentialCreationOptionsJSON,
	startRegistration,
} from '@simplewebauthn/browser';
import { beginRecovery, completeRecovery, proveRecovery } from './api';
import {
	credentialSupportsPrf,
	evaluatePrfSecret,
	generateRecoveryPhrase,
	normalizeRecoveryPhrase,
	prfSupportProbeExtension,
	recoveryVerifier,
	signRecoveryComplete,
	signRecoveryProof,
	unwrapIdentityWithRecoveryPhrase,
	wrapIdentityWithPrf,
	wrapIdentityWithRecoveryPhrase,
} from './identity';

// Signing in with the recovery phrase (ADR 44) runs in three steps, and only
// the last one changes anything for the owner.

export interface ProvedRecovery {
	ceremonyId: string;
	options: PublicKeyCredentialCreationOptionsJSON;
	// identity is the age private key the old phrase opened. It stays in memory
	// and goes no further than the wrapping of the new passkey and new phrase.
	identity: string;
}

export interface RecoveryPasskey {
	credential: unknown;
	wrappedIdentity: string;
	newPhrase: string;
	recoveryWrappedIdentity: string;
}

// proveRecoveryPhrase signs in to the ceremony with the phrase and opens the
// identity with it. A phrase that signs but does not open the identity is
// refused here, since going on would lock the owner out later.
export async function proveRecoveryPhrase(
	phrase: string,
): Promise<ProvedRecovery> {
	const words = normalizeRecoveryPhrase(phrase);
	const begun = await beginRecovery();
	const proved = await proveRecovery({
		id: begun.id,
		signature: signRecoveryProof(words, begun.id, begun.challenge),
	});
	const identity = await unwrapIdentityWithRecoveryPhrase(
		proved.recovery_wrapped_identity,
		words,
	);
	const { publicKey } = proved.options as unknown as {
		publicKey: PublicKeyCredentialCreationOptionsJSON;
	};

	return { ceremonyId: proved.ceremony_id, options: publicKey, identity };
}

// createRecoveryPasskey makes the new passkey and the replacement phrase. The
// server hears nothing yet: the attestation waits in memory for the last step.
export async function createRecoveryPasskey(
	proved: ProvedRecovery,
): Promise<RecoveryPasskey> {
	const credential = await startRegistration({
		optionsJSON: {
			...proved.options,
			extensions: {
				...proved.options.extensions,
				...prfSupportProbeExtension(),
			},
		},
	});
	const prfSecret = credentialSupportsPrf(credential.clientExtensionResults)
		? await evaluatePrfSecret(credential.id)
		: undefined;
	const newPhrase = generateRecoveryPhrase();
	const recoveryWrappedIdentity = await wrapIdentityWithRecoveryPhrase(
		proved.identity,
		newPhrase,
	);
	// A blob that does not open with its own phrase would lock the owner out.
	if (
		(await unwrapIdentityWithRecoveryPhrase(
			recoveryWrappedIdentity,
			newPhrase,
		)) !== proved.identity
	) {
		throw new Error('the new recovery phrase did not check out');
	}

	return {
		credential,
		wrappedIdentity: prfSecret
			? await wrapIdentityWithPrf(proved.identity, prfSecret)
			: '',
		newPhrase,
		recoveryWrappedIdentity,
	};
}

// commitRecovery is the one call that changes anything: it swaps the owner's
// passkeys and phrase and signs in.
export async function commitRecovery(
	proved: ProvedRecovery,
	passkey: RecoveryPasskey,
	oldPhrase: string,
): Promise<void> {
	const verifier = recoveryVerifier(passkey.newPhrase);
	const { oldSignature, newSignature } = signRecoveryComplete(
		normalizeRecoveryPhrase(oldPhrase),
		passkey.newPhrase,
		{
			ceremonyId: proved.ceremonyId,
			wrappedIdentity: passkey.wrappedIdentity,
			recoveryWrappedIdentity: passkey.recoveryWrappedIdentity,
			recoveryVerifier: verifier,
		},
	);

	await completeRecovery({
		ceremony_id: proved.ceremonyId,
		credential: passkey.credential as Record<string, unknown>,
		wrapped_identity: passkey.wrappedIdentity || undefined,
		recovery_wrapped_identity: passkey.recoveryWrappedIdentity,
		recovery_verifier: verifier,
		old_signature: oldSignature,
		new_signature: newSignature,
	});
}
