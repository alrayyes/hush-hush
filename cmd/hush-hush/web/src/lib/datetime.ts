// Which of these a display uses (alrayyes/hush-hush#1483, superseding the
// absolute-everywhere choice of #426): a past time that answers "how recent?"
// is formatRecent, relative for a week and then a date. A record, such as the
// audit log, keeps formatTimestamp or a date, since it is read to place an
// event in time. Whatever isn't already exact is shown through
// ExactTime.svelte, which puts formatExact a tap or a key press away.
//
// options exists so a test can pin the locale/timezone for a
// deterministic assertion - real call sites always omit it and get the
// viewer's own browser locale and local timezone.
type Options = { locale?: string; timeZone?: string };

// formatTimestamp renders an ISO 8601 instant as a locale-formatted date
// + time, for a record.
export function formatTimestamp(iso: string, options?: Options): string {
	return new Intl.DateTimeFormat(options?.locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
		timeZone: options?.timeZone,
	}).format(new Date(iso));
}

// formatDate is formatTimestamp without the time of day, for an instant whose
// minute nobody acts on: when a token was made or runs out
// (alrayyes/hush-hush#1132). Cloudscape's timestamp pattern shows the date
// alone when a value doesn't need time precision
// (https://cloudscape.design/patterns/general/timestamps/). The day is the
// viewer's own, and the caller's <time> keeps the full instant in its title.
export function formatDate(iso: string, options?: Options): string {
	return new Intl.DateTimeFormat(options?.locale, {
		dateStyle: 'medium',
		timeZone: options?.timeZone,
	}).format(new Date(iso));
}

// formatShortDate is a past date: the year only once it isn't the current one,
// both as the viewer's own timezone counts them.
export function formatShortDate(
	iso: string,
	now: Date,
	options?: Options,
): string {
	const date = new Date(iso);
	const year = new Intl.DateTimeFormat('en-US', {
		year: 'numeric',
		timeZone: options?.timeZone,
	});

	return new Intl.DateTimeFormat(options?.locale, {
		day: 'numeric',
		month: 'short',
		year: year.format(date) === year.format(now) ? undefined : 'numeric',
		timeZone: options?.timeZone,
	}).format(date);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const RELATIVE_FOR = 7 * DAY;

// formatRecent says how long ago something happened ("3h ago") while it is at
// most 7 days old, then gives the date. An instant ahead of the browser's
// clock is that clock being off, so it reads as now.
export function formatRecent(
	iso: string,
	now: Date,
	options?: Options,
): string {
	const age = Math.max(0, now.getTime() - new Date(iso).getTime());

	if (age > RELATIVE_FOR) return formatShortDate(iso, now, options);

	// narrow is "3h ago" in English, but a bare "-3 h" in French and Russian.
	const resolved = new Intl.RelativeTimeFormat(options?.locale);
	const english = resolved.resolvedOptions().locale.startsWith('en');
	const relative = new Intl.RelativeTimeFormat(options?.locale, {
		style: english ? 'narrow' : 'short',
	});

	if (age >= DAY) return relative.format(-Math.floor(age / DAY), 'day');
	if (age >= HOUR) return relative.format(-Math.floor(age / HOUR), 'hour');
	if (age >= MINUTE) {
		return relative.format(-Math.floor(age / MINUTE), 'minute');
	}

	return new Intl.RelativeTimeFormat(options?.locale, {
		numeric: 'auto',
	}).format(0, 'second');
}

// formatExact is the instant behind a shortened value: to the second, with the
// zone it is given in.
export function formatExact(iso: string, options?: Options): string {
	return new Intl.DateTimeFormat(options?.locale, {
		dateStyle: 'medium',
		timeStyle: 'long',
		timeZone: options?.timeZone,
	}).format(new Date(iso));
}

// formatRemaining turns an expiry instant into a short "time left" label
// for a token's badge: whole days, else whole hours, else whole minutes,
// rounding down so it never promises more time than there is. `now` is a
// parameter so a test can pin the clock; call sites pass `new Date()`.
//
// It only ever describes time left on a token the server calls active. Whether
// a token has expired is the server's answer (`status`, alrayyes/hush-hush
// #536), never the browser clock's. If the browser's clock says the time is
// already up while the server says it isn't, the clock is the one that's off,
// so there is no honest duration to show: it returns null and the caller shows
// the status word instead.
export function formatRemaining(expiresAt: string, now: Date): string | null {
	const ms = new Date(expiresAt).getTime() - now.getTime();

	if (ms <= 0) return null;

	const minutes = Math.floor(ms / 60_000);
	if (minutes < 1) return '<1m left';
	if (minutes < 60) return `${minutes}m left`;

	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h left`;

	return `${Math.floor(hours / 24)}d left`;
}
