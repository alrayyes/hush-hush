<script lang="ts">
import { ApiError } from '#lib/api.js';
import CopyableValue from '#lib/CopyableValue.svelte';
import { Button } from '#lib/components/ui/button/index.js';
import * as Card from '#lib/components/ui/card/index.js';
import { Input } from '#lib/components/ui/input/index.js';
import { type RecoveryStage, recoveryErrorMessage } from '#lib/error-copy.js';
import { isRecoveryPhraseValid, isRecoveryWord } from '#lib/identity.js';
import {
	commitRecovery,
	createRecoveryPasskey,
	type ProvedRecovery,
	proveRecoveryPhrase,
	type RecoveryPasskey,
} from '#lib/recovery-signin.js';
import { takeDestination } from '#lib/return-to.js';
import { goto, invalidate } from '$app/navigation';

const WORD_COUNT = 12;

let words = $state<string[]>(Array.from({ length: WORD_COUNT }, () => ''));
let touched = $state<boolean[]>(
	Array.from({ length: WORD_COUNT }, () => false),
);
let step = $state<'words' | 'passkey' | 'save'>('words');
let proved = $state<ProvedRecovery>();
let passkey = $state<RecoveryPasskey>();
let saved = $state(false);
let pending = $state(false);
let error = $state('');

const phrase = $derived(words.map((w) => w.trim().toLowerCase()).join(' '));
const allOnList = $derived(words.every((w) => isRecoveryWord(w)));
const checksumOk = $derived(allOnList && isRecoveryPhraseValid(phrase));
const checksumBad = $derived(allOnList && !checksumOk);

// A paste or an autofill lands the whole phrase in one box: spread it, so
// nobody types twelve words one at a time.
function setWord(index: number, value: string) {
	const parts = value.trim().split(/\s+/).filter(Boolean);
	if (parts.length <= 1) {
		words[index] = value.trim();

		return;
	}
	parts.slice(0, WORD_COUNT - index).forEach((part, offset) => {
		words[index + offset] = part;
		touched[index + offset] = true;
	});
}

async function run(stage: RecoveryStage, action: () => Promise<void>) {
	pending = true;
	error = '';
	try {
		await action();
	} catch (err) {
		error = recoveryErrorMessage(err, stage);
	} finally {
		pending = false;
	}
}

const prove = () =>
	run('phrase', async () => {
		proved = await proveRecoveryPhrase(phrase);
		step = 'passkey';
	});

const makePasskey = () =>
	run('passkey', async () => {
		if (!proved) return;
		passkey = await createRecoveryPasskey(proved);
		step = 'save';
	});

const finish = () =>
	run('finish', async () => {
		if (!(proved && passkey)) return;
		try {
			await commitRecovery(proved, passkey, phrase);
		} catch (err) {
			// The ceremony ran out, so nothing changed: the only way on is to start
			// again from the words.
			if (err instanceof ApiError && err.status === 401) {
				proved = undefined;
				passkey = undefined;
				saved = false;
				step = 'words';
			}
			throw err;
		}
		await invalidate('app:auth');
		await goto(takeDestination());
	});
</script>

<svelte:head>
	<title>Sign in with your recovery phrase - hush-hush</title>
</svelte:head>

<main class="mx-auto my-8 w-full max-w-lg px-4 sm:my-16">
	<Card.Root>
		<Card.Header>
			<Card.Title>
				<h1>Sign in with your recovery phrase</h1>
			</Card.Title>
		</Card.Header>
		<Card.Content class="flex flex-col gap-4">
			{#if step === 'words'}
				<p class="m-0 text-sm text-text-muted">
					Enter your 12 words. Nothing changes until the last button.
				</p>
				<form
					class="flex flex-col gap-4"
					onsubmit={(event) => {
						event.preventDefault();
						if (checksumOk && !pending) prove();
					}}
				>
					<div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
						{#each words as _word, index (index)}
							{const bad = $derived(touched[index] && words[index] !== '' && !isRecoveryWord(words[index]))}
							<div class="flex flex-col gap-1">
								<label for="word-{index}" class="text-sm">Word {index + 1}</label>
								<Input
									id="word-{index}"
									class="min-h-11 compact:min-h-9"
									autocomplete="off"
									autocapitalize="none"
									spellcheck={false}
									value={words[index]}
									oninput={(event) => setWord(index, event.currentTarget.value)}
									onblur={() => (touched[index] = true)}
									aria-invalid={bad}
									aria-describedby={bad ? `word-${index}-error` : undefined}
								/>
								{#if bad}
									<p id="word-{index}-error" class="m-0 text-sm text-error">
										Word {index + 1} is not a recovery word.
									</p>
								{/if}
							</div>
						{/each}
					</div>
					{#if checksumBad}
						<p class="m-0 text-sm text-error">
							Those words are all real, but not in a phrase that adds up. Check the order.
						</p>
					{/if}
					<Button type="submit" class="min-h-11 compact:min-h-9" disabled={!checksumOk || pending}>
						{pending ? 'Checking…' : 'Continue'}
					</Button>
				</form>
			{:else if step === 'passkey'}
				<p class="m-0 text-sm text-text-muted">
					Your phrase is right. Now make a new passkey on this device. Your old passkeys stop working
					when you finish.
				</p>
				<Button class="min-h-11 compact:min-h-9" disabled={pending} onclick={makePasskey}>
					Create a new passkey
				</Button>
			{:else if passkey}
				<p class="m-0 text-sm text-text-muted">
					This is your new recovery phrase. Write it down. It is shown once, and your old phrase stops
					working when you finish.
				</p>
				<CopyableValue value={passkey.newPhrase} label="New recovery phrase words" noun="phrase" />
				<label class="flex min-h-11 items-center gap-2 text-sm">
					<input type="checkbox" bind:checked={saved} />
					I've saved this phrase somewhere safe
				</label>
				<Button class="min-h-11 compact:min-h-9" disabled={!saved || pending} onclick={finish}>
					Finish and sign in
				</Button>
			{/if}

			{#if error}
				<p role="alert" class="text-error">{error}</p>
			{/if}
			<a href="/login" class="text-sm">Back to sign in</a>
		</Card.Content>
	</Card.Root>
</main>
