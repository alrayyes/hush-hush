import { describe, expect, it } from 'vitest';
import { generateEscrowedIdentity } from './identity';

describe('generateEscrowedIdentity', () => {
	// Consumers hold X25519 keys and the server takes nothing else, and age
	// refuses to seal to post-quantum and classic recipients together.
	it('makes a classic X25519 key pair', async () => {
		const { identity, publicKey } = await generateEscrowedIdentity();

		expect(identity).toMatch(/^AGE-SECRET-KEY-1/);
		expect(publicKey).toMatch(/^age1[02-9ac-hj-np-z]{58}$/);
	});
});
