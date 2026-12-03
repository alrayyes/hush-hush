<script lang="ts">
import { onMount } from 'svelte';
import { getAuthStatus } from '#lib/api.js';
import { login, registerPasskey } from '#lib/auth.js';
import CopyableValue from '#lib/CopyableValue.svelte';
import { Button } from '#lib/components/ui/button/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import { registrationErrorMessage } from '#lib/error-copy.js';
import { goto, invalidate } from '$app/navigation';

let pending = $state(false);
let error = $state('');

// recoveryPhrase is only ever set once, right after a first-ever
// registration succeeds (specs/users/spec.md's "Break-glass recovery
// phrase" requirement: shown once, never re-displayed, never requested
// back from the server). Navigating away from /login only happens once
// this dialog closes - dismissing it any way (the "Continue" button, the
// overlay, Escape) all funnel through the same closeRecoveryPhrase.
let recoveryPhrase = $state<string | null>(null);

async function closeRecoveryPhrase() {
	recoveryPhrase = null;
	await invalidate('app:auth');
	await goto('/');
}

// bootstrapped is undefined while the status check is in flight or has
// failed, so the login page shows neither action until it resolves -
// avoids flashing the wrong one, and avoids ever offering "register" to
// an already-bootstrapped install or "log in" to a fresh one with no way
// in (openspec/changes/gate-passkey-registration-ui/design.md's "Loading
// state" decision).
let bootstrapped = $state<boolean | undefined>(undefined);
let statusFailed = $state(false);

async function loadStatus() {
	statusFailed = false;

	try {
		bootstrapped = await getAuthStatus();
	} catch {
		statusFailed = true;
	}
}

onMount(loadStatus);

async function handleLogin() {
	pending = true;
	error = '';

	try {
		await login();
		await invalidate('app:auth');
		await goto('/');
	} catch {
		// web-ui/spec.md's "Failed ceremony shows an error, not a crash"
		// scenario - a rejected/cancelled browser prompt and a rejected
		// assertion both land here, and neither gets more detail than
		// this: the real reason (wrong key, unknown credential, a
		// cancelled prompt) isn't this visitor's to know.
		error =
			"Login failed. Check that you're using a registered passkey and try again.";
	} finally {
		pending = false;
	}
}

// The server accepts an anonymous registration only when no admin
// account exists yet (auth/spec.md's "Registering a first passkey"
// scenario) - registering another one afterward is settings' own job,
// behind a real session. Only reachable here while bootstrapped is
// false, since the page renders exactly one primary action
// (alrayyes/hush-hush#248).
async function handleRegister() {
	pending = true;
	error = '';

	try {
		const result = await registerPasskey();

		if (result.recoveryPhrase) {
			// The recovery phrase dialog itself is what navigates onward
			// once dismissed - see closeRecoveryPhrase.
			recoveryPhrase = result.recoveryPhrase;
		} else {
			await invalidate('app:auth');
			await goto('/');
		}
	} catch (err) {
		// Whatever refused it, there may be an account to log in to by now.
		await loadStatus();
		error = registrationErrorMessage(
			err,
			statusFailed ? undefined : bootstrapped,
		);
	} finally {
		pending = false;
	}
}
</script>

<svelte:head>
	<title>Log in - hush-hush</title>
</svelte:head>

<main class="mx-auto my-16 max-w-sm px-4 text-center">
	<h1>hush-hush</h1>

	{#if statusFailed}
		<p role="alert" class="text-error">Couldn't reach the server. Try again.</p>
		<Button onclick={loadStatus}>Retry</Button>
	{:else if bootstrapped === undefined}
		<p>Checking account status…</p>
	{:else if bootstrapped}
		<p>Sign in with a passkey registered to this account.</p>

		<Button onclick={handleLogin} disabled={pending}>
			{pending ? 'Waiting for your passkey…' : 'Log in with a passkey'}
		</Button>
	{:else}
		<p>No account yet - register the first passkey to set one up.</p>

		<Button onclick={handleRegister} disabled={pending}>
			{pending ? 'Waiting for your passkey…' : 'Register passkey'}
		</Button>
	{/if}

	{#if error}
		<p role="alert" class="text-error">{error}</p>
	{/if}
</main>

<Dialog.Root
	open={recoveryPhrase !== null}
	onOpenChange={(open) => {
		if (!open) closeRecoveryPhrase();
	}}
>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>Save your recovery phrase</Dialog.Title>
		</Dialog.Header>
		<p role="alert" class="font-bold text-warning">
			This phrase is shown once. It will not be shown again, and the server
			never stores a copy - write it down and keep it somewhere safe.
		</p>
		<CopyableValue
			value={recoveryPhrase ?? ''}
			label="Recovery phrase"
			noun="recovery phrase"
		/>
		<Dialog.Footer>
			<Button onclick={closeRecoveryPhrase}>I've saved it</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
