// Where a signed-out visitor was headed, so sign-in can send them back
// (#1341). The path lives in sessionStorage, never in the URL, and only a
// known app path is ever kept, so it can't become an open redirect. It
// holds no credential: the session is still the httpOnly cookie of ADR 13.
const key = 'hush-hush:return-to';

const labels: Record<string, string> = {
	'/': 'Secrets',
	'/consumers': 'Consumers',
	'/audit-log': 'Audit log',
	'/settings': 'Settings',
};

// Returns the path when it's one of the app's own, otherwise null. The
// pathname must match exactly, so '/settings/../x', '//host' and
// 'https://host' all fail; the query is kept.
function known(value: string | null): string | null {
	if (!value?.startsWith('/') || value.startsWith('//')) return null;

	const [pathname] = value.split('?', 1);
	const secret = /^\/secrets\/(?!\.+$)[A-Za-z0-9._~-]+$/.test(pathname);

	if (!secret && !(pathname in labels)) return null;

	return value;
}

// Blocked storage just means no return trip: sign-in still goes to '/'.
function read(): string | null {
	try {
		return sessionStorage.getItem(key);
	} catch {
		return null;
	}
}

export function rememberDestination(path: string): void {
	const ok = known(path);

	try {
		if (ok) sessionStorage.setItem(key, ok);
		else sessionStorage.removeItem(key);
	} catch {
		// Nothing to remember it in.
	}
}

export function clearDestination(): void {
	try {
		sessionStorage.removeItem(key);
	} catch {
		// Nothing to clear.
	}
}

// The stored path, cleared as it is read. Anything unknown goes to '/'.
export function takeDestination(): string {
	const ok = known(read());

	clearDestination();

	return ok ?? '/';
}

// The page name for "Sign in to continue to <name>.", or null.
export function destinationLabel(): string | null {
	const ok = known(read());

	if (!ok) return null;

	const [pathname] = ok.split('?', 1);

	return labels[pathname] ?? 'the secret';
}
