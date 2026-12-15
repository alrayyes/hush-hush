// The end-user help (alrayyes/hush-hush#1261). It's data in the bundle, so
// search needs no index file and no request. Plain, task-first language; no
// server setup, API or design records here. `**x**` is bold, `x` in
// backticks is code.

export type Block =
	| { h: string }
	| { p: string }
	| { ol: string[] }
	| { warn: string };

export type Article = { id: string; title: string; blocks: Block[] };

export const articles: Article[] = [
	{
		id: 'getting-started',
		title: 'Getting started',
		blocks: [
			{
				p: 'hush-hush keeps secrets, such as passwords and API tokens, sealed so that only the machines and people you pick can open them. It stores the sealed copy and can’t read it.',
			},
			{ h: 'Your first secret' },
			{
				ol: [
					'On **Consumers**, add each machine or app that needs secrets, with its public key.',
					'On **Secrets**, select **New secret** and pick those consumers.',
					'Open the secret and copy the command that fetches it.',
				],
			},
		],
	},
	{
		id: 'secrets',
		title: 'Working with secrets',
		blocks: [
			{
				p: 'A secret is a value, like an API token or password, sealed so only the consumers you pick can open it.',
			},
			{ h: 'Add a secret' },
			{
				ol: [
					'Select **New secret**.',
					'Give it a name and the value, and a description and tags if you like.',
					'Pick the consumers allowed to read it under **Used by**, then select **Create**. Your browser seals the value before it’s sent.',
				],
			},
			{ h: 'Change or replace it' },
			{
				p: 'Use **Edit** to change the name, description or tags, and open **Replace the value** to enter a new value. To change who can read it, enter the value there too, unless you kept a readable copy for yourself.',
			},
			{ h: 'Delete it' },
			{
				warn: 'Deleting is permanent. Anything that still fetches the secret, a deploy job for example, will start failing.',
			},
			{ p: 'Open the secret’s menu and select **Delete…**.' },
			{ h: 'Find a secret' },
			{
				p: 'Type in the filter box. Use **Filters** to narrow by tag and more.',
			},
		],
	},
	{
		id: 'fetching',
		title: 'Fetching a secret',
		blocks: [
			{
				p: 'Open a secret to see the command that fetches it with `hush-hush-cli`. It needs two things from whoever runs it:',
			},
			{
				ol: [
					'A **consumer token** for a consumer the secret is shared with, set as `HUSH_HUSH_CONSUMER_TOKEN`. Create one in **Settings**.',
					'That consumer’s private key, which `--identity-command` reads, for example from a password manager.',
				],
			},
			{
				p: 'Set `HUSH_HUSH_SERVER` to the address you use for this site. The value is opened on your machine, never on the server.',
			},
		],
	},
	{
		id: 'consumers',
		title: 'Consumers and keys',
		blocks: [
			{
				p: 'A consumer is a machine, app or person that reads secrets. It has a name and a public key that starts `age1`.',
			},
			{ h: 'Add one' },
			{
				ol: [
					'Make a key pair on the consumer with `age-keygen -o consumer.key`. Keep that file there.',
					'Select **Add consumer**, give it a name and paste the public key that `age-keygen` printed.',
				],
			},
			{ h: 'Replace a key' },
			{
				p: 'On **Consumers**, select **Replace key** beside the consumer and paste the new one. It applies to values sealed from then on. So for each secret the consumer uses, select **Edit**, open **Replace the value** and enter the value again.',
			},
			{ h: 'See what it reads' },
			{ p: 'Select a consumer’s name to list its secrets.' },
		],
	},
	{
		id: 'tokens',
		title: 'Bearer tokens and consumer tokens',
		blocks: [
			{
				p: 'A **bearer token** lets a tool add, change and delete secrets. A **consumer token** only lets one consumer read the secrets shared with it.',
			},
			{
				p: 'Both are shown once, when created. Every token expires. While it works, **Rotate** gives it a new one under the same name, and **Revoke** stops it. An expired or revoked token can only be deleted.',
			},
		],
	},
	{
		id: 'sealed-values',
		title: 'Sealed values',
		blocks: [
			{
				p: 'A sealed value is the secret after your browser encrypted it to its consumers’ public keys. It’s unreadable without one of their private keys.',
			},
			{
				p: 'View it from a secret’s menu, or copy it from the menu on the secret’s own page. It is not the secret itself.',
			},
		],
	},
	{
		id: 'recovery-phrase',
		title: 'Your recovery phrase',
		blocks: [
			{
				p: 'When you registered your first passkey, you saw a recovery phrase once. It holds your own key, the one that opens your readable copies. No screen here takes it, so it won’t sign you in if you lose every passkey.',
			},
			{
				warn: 'The server keeps no copy. Store the phrase offline.',
			},
		],
	},
	{
		id: 'audit-log',
		title: 'Audit log',
		blocks: [
			{
				p: 'The audit log lists every time a secret was created, read, changed or deleted, and by what.',
			},
			{
				p: 'Filter it to find an event. On a wide screen, select a column header to sort. **Export CSV** and **Export JSON** save the page you’re looking at.',
			},
		],
	},
	{
		id: 'settings',
		title: 'Settings',
		blocks: [
			{ h: 'Passkeys' },
			{
				p: 'Passkeys sign you in. Add one on each device you use. You can’t delete your last one.',
			},
			{ h: 'Tokens' },
			{
				p: 'Create, extend, rotate and revoke bearer and consumer tokens on their own tabs. A token close to expiry says so. Extend is on each row; Rotate and Revoke are under the … menu. A token at its limit can only be rotated.',
			},
		],
	},
	{
		id: 'troubleshooting',
		title: 'Troubleshooting',
		blocks: [
			{ h: 'A fetch says “not found”' },
			{
				p: 'Check the name, and that the secret is shared with the consumer the token belongs to.',
			},
			{ h: 'A fetch says you aren’t allowed' },
			{
				p: 'The token may have expired or been revoked. Create a new one in **Settings**.',
			},
			{ h: 'The value won’t open' },
			{
				p: 'The private key doesn’t match the consumer’s public key. If the key was replaced, enter the secret’s value again with **Edit**.',
			},
			{ h: 'A consumer shows “(no key)”' },
			{
				p: 'One marked “(no key)” can be picked, but the value isn’t sealed to it. Set its key on **Consumers**, then enter the value again.',
			},
		],
	},
];

export function article(id: string): Article | undefined {
	return articles.find((a) => a.id === id);
}

// The article the "?" on a page opens.
export function pageArticle(path: string): string {
	if (path.startsWith('/secrets/')) return 'fetching';
	const byPath: Record<string, string> = {
		'/consumers': 'consumers',
		'/audit-log': 'audit-log',
		'/settings': 'settings',
	};
	return byPath[path] ?? 'secrets';
}

export function blockText(block: Block): string {
	const text =
		'ol' in block
			? block.ol.join(' ')
			: 'p' in block
				? block.p
				: 'warn' in block
					? block.warn
					: block.h;
	return text.replace(/\*\*|`/g, '');
}

export function plainText(a: Article): string {
	return [a.title, ...a.blocks.map(blockText)].join(' ');
}
