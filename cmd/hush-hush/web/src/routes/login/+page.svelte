<script lang="ts">
import { onMount } from 'svelte';
import { getAuthStatus } from '#lib/api.js';
import { login, registerPasskey } from '#lib/auth.js';
import CopyableValue from '#lib/CopyableValue.svelte';
import { Button } from '#lib/components/ui/button/index.js';
import * as Card from '#lib/components/ui/card/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import {
	loginErrorMessage,
	registrationErrorMessage,
} from '#lib/error-copy.js';
import { destinationLabel, takeDestination } from '#lib/return-to.js';
import { goto, invalidate } from '$app/navigation';
import { page } from '$app/state';

const startingOverUrl =
	'https://github.com/alrayyes/hush-hush#starting-over-without-a-passkey';

// Read once: signing in clears it, and the message shouldn't vanish first.
const heading = destinationLabel();

let pending = $state(false);
let error = $state('');

// recoveryPhrase is only ever set once, right after a first-ever
// registration succeeds (specs/users/spec.md's "Break-glass recovery
// phrase" requirement: shown once, never re-displayed, never requested
// back from the server). Navigating away from /login only happens once
// this dialog closes. Only the "I've saved it" button closes it, and only
// once the box is ticked: the overlay and Escape are held, because this
// screen is the only copy of the phrase.
let recoveryPhrase = $state<string | null>(null);
let saved = $state(false);

function hold(event: Event) {
	event.preventDefault();
}

async function closeRecoveryPhrase() {
	recoveryPhrase = null;
	await invalidate('app:auth');
	await goto(takeDestination());
}

// bootstrapped is undefined while the status check is in flight or has
// failed, so the login page shows neither action until it resolves -
// avoids flashing the wrong one, and avoids ever offering "register" to
// an already-bootstrapped install or "sign in" to a fresh one with no way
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

onMount(() => {
	// Already signed in: nothing to do here, so carry on to the app (#1341).
	if (page.data.authenticated) {
		goto(takeDestination());

		return;
	}

	loadStatus();
});

async function handleLogin() {
	pending = true;
	error = '';

	try {
		await login();
		await invalidate('app:auth');
		await goto(takeDestination());
	} catch (err) {
		// web-ui/spec.md's "Failed ceremony shows an error, not a crash"
		// scenario. loginErrorMessage tells a closed prompt, a refused
		// passkey, an unreachable server and a browser without passkeys
		// apart, and never passes the server's own wording on.
		error = loginErrorMessage(err);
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
			await goto(takeDestination());
		}
	} catch (err) {
		// Whatever refused it, there may be an account to sign in to by now.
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
	<title>Sign in - hush-hush</title>
</svelte:head>

<main class="mx-auto my-8 w-full max-w-sm px-4 sm:my-16">
	<Card.Root>
		<Card.Header>
			<Card.Title>
				<h1>{bootstrapped === false ? 'Set up hush-hush' : 'Sign in'}</h1>
			</Card.Title>
		</Card.Header>
		<Card.Content class="flex flex-col gap-4">
			{#if statusFailed}
				<p role="alert" class="text-error">
					Couldn't reach the server. Try again.
				</p>
				<Button class="h-11 w-full" onclick={loadStatus}>Retry</Button>
			{:else if bootstrapped === undefined}
				<p>Checking account status…</p>
			{:else if bootstrapped}
				<p>
					{heading
						? `Sign in to continue to ${heading}.`
						: 'Use a passkey registered to this account.'}
				</p>

				<Button class="h-11 w-full" onclick={handleLogin} disabled={pending}>
					{pending ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
				</Button>

				<details>
					<summary class="cursor-pointer">Can't sign in?</summary>
					<p class="mt-2">
						<a href="/login/recover" class="inline-flex min-h-11 items-center">Use your recovery phrase</a>
						to sign in and make a new passkey.
					</p>
					<p class="mt-2">
						If you have no passkey and no phrase, see
						<a href={startingOverUrl}>Starting over without a passkey</a>.
					</p>
				</details>
			{:else}
				<p>No account yet. Create the first passkey to set one up.</p>

				<Button
					class="h-11 w-full"
					onclick={handleRegister}
					disabled={pending}
				>
					{pending ? 'Waiting for your passkey…' : 'Create a passkey'}
				</Button>
			{/if}

			{#if error}
				<p role="alert" class="text-error">{error}</p>
			{/if}
		</Card.Content>
	</Card.Root>
</main>

<Dialog.Root
	open={recoveryPhrase !== null}
>
	<Dialog.Content
		onEscapeKeydown={hold}
		onInteractOutside={hold}
		showCloseButton={false}
	>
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
		<label class="flex min-h-11 compact:min-h-9 items-center gap-2 text-sm">
			<input type="checkbox" class="size-5" bind:checked={saved} />
			I've saved this phrase somewhere safe
		</label>
		<Dialog.Footer>
			<Button
				class="min-h-11 compact:min-h-9"
				disabled={!saved}
				onclick={closeRecoveryPhrase}>I've saved it</Button
			>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
