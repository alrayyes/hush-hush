<script lang="ts">
import { navigating, page } from '$app/state';
import '../app.css';
import LockIcon from '@lucide/svelte/icons/lock';
import ScrollTextIcon from '@lucide/svelte/icons/scroll-text';
import SettingsIcon from '@lucide/svelte/icons/settings';
import TerminalIcon from '@lucide/svelte/icons/terminal';
import UserIcon from '@lucide/svelte/icons/user';
import { getPreferences, logout, putTheme } from '#lib/api.js';
import favicon from '#lib/assets/favicon.svg';
import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
import * as Dialog from '#lib/components/ui/dialog/index.js';
import Footer from '#lib/Footer.svelte';
import NavProgress from '#lib/NavProgress.svelte';
import { parseObjectFilters } from '#lib/object-filters.js';
import ThemeToggle from '#lib/ThemeToggle.svelte';
import {
	applyTheme,
	readStoredTheme,
	reconcileTheme,
	storeTheme,
	type Theme,
} from '#lib/theme.js';
import { goto, invalidate } from '$app/navigation';
import type { LayoutData } from './$types';

let {
	data,
	children,
}: { data: LayoutData; children: import('svelte').Snippet } = $props();

let accountOpen = $state(false);

// #1335: a signed-in owner's theme lives on the server too, so it follows
// them to another browser. Saving is best effort: the page has already
// changed, and a failed save must not undo that.
let chosenHere = false;

// A click on the toggle beats a saved theme still on its way: the owner's
// latest choice is the one to keep.
function toggled(theme: Theme) {
	if (data.authenticated) chosenHere = true;
	saveTheme(theme);
}

function saveTheme(theme: Theme) {
	if (!data.authenticated) return;

	putTheme(theme).catch(() => {});
}

$effect(() => {
	if (!data.authenticated) return;

	let live = true;

	getPreferences()
		.then(({ theme: saved }) => {
			if (!live || chosenHere) return;

			const shown = document.documentElement.getAttribute('data-theme');
			const { adopt, save } = reconcileTheme(
				saved,
				shown === 'dark' ? 'dark' : 'light',
				readStoredTheme(),
			);

			if (adopt) {
				applyTheme(adopt);
				storeTheme(adopt);
			}

			if (save) saveTheme(save);
		})
		.catch(() => {});

	return () => {
		live = false;
	};
});

async function handleLogout() {
	await logout();
	await invalidate('app:auth');
	await goto('/login');
}

// #301: the current page gets both a visual difference and
// aria-current="page" - either alone loses half the audience (a11y
// research linked from that issue). Exact pathname match, not a prefix
// one: /consumers?used_by=... and /consumers?page=2 both keep
// page.url.pathname === '/consumers', but nothing here nests routes
// under one another the way a prefix match would need to handle.
const navLinks = [
	{ href: '/', label: 'Secrets', icon: LockIcon },
	{ href: '/consumers', label: 'Consumers', icon: TerminalIcon },
	{ href: '/audit-log', label: 'Audit log', icon: ScrollTextIcon },
	{ href: '/settings', label: 'Settings', icon: SettingsIcon },
];

// A consumer's secrets sit at / but belong to Consumers
// (alrayyes/hush-hush#1256).
const section = $derived(
	page.url.pathname === '/' && parseObjectFilters(page.url.searchParams).from
		? '/consumers'
		: page.url.pathname,
);
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<NavProgress active={!!navigating.to} />

<!-- #481: one banner at every width. Brand, optional instance label and
     status pill sit on the left; below md the account actions (theme toggle,
     Log out) collapse behind one account button so the bar stays on one or
     two rows at 320px. md+ keeps the nav and the actions inline. -->
<header
	class="topbar flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3"
>
	<div class="flex items-center gap-2">
		<img src="/icons/icon.svg" alt="" width="24" height="24" class="size-6" />
		<span class="font-mono font-bold">HUSH-HUSH</span>
		{#if data.environment !== undefined}
			<span
				class="rounded border border-border px-1.5 py-0.5 text-xs font-semibold uppercase text-text-muted"
				>{data.environment}</span
			>
		{/if}
	</div>
	<span
		class="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs font-semibold text-text-muted"
	>
		<!-- A filled dot when up, a hollow ring when down: not colour alone. -->
		<span
			aria-hidden="true"
			class={[
				'size-2 rounded-full',
				data.healthy ? 'bg-success' : 'border-2 border-error',
			]}
		></span>
		{data.healthy ? 'Online' : 'Offline'}
	</span>
	{#if data.authenticated}
		<nav
			aria-label="Primary"
			class="hidden flex-1 flex-wrap items-center gap-2 md:flex md:gap-4"
		>
			{#each navLinks as link (link.href)}
				<Button
					href={link.href}
					variant="ghost"
					aria-current={section === link.href ? 'page' : undefined}
					class={section === link.href
						? 'h-auto rounded-none border-0 border-b-2 border-b-accent px-1 py-1 font-bold no-underline'
						: 'h-auto rounded-none border-0 border-b-2 border-transparent px-1 py-1 no-underline'}
				>
					{link.label}
				</Button>
			{/each}
		</nav>
	{/if}
	<div class="topbar-actions ml-auto hidden items-center gap-2 md:flex">
		<ThemeToggle onchange={toggled} />
		{#if data.authenticated}
			<Button variant="outline" onclick={handleLogout}>Log out</Button>
		{/if}
	</div>
	<div class="topbar-actions ml-auto flex items-center gap-2 md:hidden">
		{#if data.authenticated}
			<Dialog.Root bind:open={accountOpen}>
				<Dialog.Trigger
					aria-label="Account menu"
					class={buttonVariants({ variant: 'ghost', size: 'icon' }) +
						' min-h-11 min-w-11'}
				>
					<UserIcon aria-hidden="true" />
				</Dialog.Trigger>
				<Dialog.Content>
					<Dialog.Header>
						<Dialog.Title>Account</Dialog.Title>
					</Dialog.Header>
					<div class="flex items-center gap-2">
						<ThemeToggle onchange={toggled} />
						<Button
							variant="outline"
							class="min-h-11"
							onclick={async () => {
								accountOpen = false;
								await handleLogout();
							}}>Log out</Button
						>
					</div>
				</Dialog.Content>
			</Dialog.Root>
		{:else}
			<ThemeToggle onchange={toggled} />
		{/if}
	</div>
</header>

{@render children()}

{#if data.authenticated}
	<!-- #480: below md the links move to a fixed bottom tab bar; the
	     wrapper's bottom padding keeps it from covering the footer. -->
	<div class="pb-20 md:pb-0">
		<Footer version={data.version} />
	</div>
	<nav
		aria-label="Primary (mobile)"
		class="fixed bottom-0 left-0 right-0 z-50 flex justify-around border-t border-border bg-surface pb-2 md:hidden"
	>
		{#each navLinks as link (link.href)}
			{@const active = section === link.href}
			<a
				href={link.href}
				aria-current={active ? 'page' : undefined}
				class={[
					'flex min-h-11 min-w-14 flex-col items-center justify-center text-xs no-underline',
					active ? 'font-bold text-accent' : 'text-text-muted',
				]}
			>
				<link.icon aria-hidden="true" class="size-5" />
				{link.label}
			</a>
		{/each}
	</nav>
{:else}
	<Footer version={data.version} />
{/if}
