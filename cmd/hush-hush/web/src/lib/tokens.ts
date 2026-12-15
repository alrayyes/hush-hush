import type { TokenStatus } from './api';
import {
	TOKEN_TTL_SECONDS_DEFAULT,
	TOKEN_TTL_SECONDS_MAX,
	TOKEN_TTL_SECONDS_MIN,
} from './api-limits';
import { formatRemaining } from './datetime';

const SECONDS_PER_DAY = 86_400;

// The TTL dialogs ask for whole days, so this is the API's default and
// limits (TokenTtlSeconds in api/openapi.yaml, through the generated
// limits) rounded inward to days: never a lifetime the server would refuse.
export const TTL_DAYS = {
	min: Math.ceil(TOKEN_TTL_SECONDS_MIN / SECONDS_PER_DAY),
	max: Math.floor(TOKEN_TTL_SECONDS_MAX / SECONDS_PER_DAY),
	default: Math.round(TOKEN_TTL_SECONDS_DEFAULT / SECONDS_PER_DAY),
};

export function ttlDaysToSeconds(days: number): number {
	return days * SECONDS_PER_DAY;
}

// The word the settings page shows for a token's status. The status itself
// is the server's answer (alrayyes/hush-hush#536); this only capitalises it.
// With none sent it shows nothing, because guessing one from the browser
// clock is the thing #536 removed.
export function tokenStatusLabel(status: TokenStatus | undefined): string {
	if (status === undefined) return '';

	return status.charAt(0).toUpperCase() + status.slice(1);
}

// tokenRemaining is the short word under a token's expiry, in the card and
// the table alike: the time left while the server calls the token active,
// otherwise Revoked or Expired. The status is the server's answer (#536); the
// clock only describes how long an active token has left. It's the only place
// a token's state shows (#1132), so an active token whose time left the clock
// can't give says nothing rather than Active.
export function tokenRemaining(
	token: { status?: TokenStatus; expires_at: string },
	now: Date = new Date(),
): string {
	if (tokenIsDead(token)) return tokenStatusLabel(token.status);

	return formatRemaining(token.expires_at, now) ?? '';
}

// tokenIsDead is whether the server calls the token revoked or expired, for
// the error colour on its note under the expiry date.
export function tokenIsDead(token: { status?: TokenStatus }): boolean {
	return token.status === 'revoked' || token.status === 'expired';
}

// A token this close to its expiry is warned about (#1251).
const EXPIRY_WARNING_DAYS = 30;

// expiryWarning is the sentence for an active token near its expiry, or null.
// Like tokenRemaining, it takes the state from the server and only the time
// left from the clock, and rounds down so it never promises more than there is.
export function expiryWarning(
	token: { status?: TokenStatus; expires_at: string },
	now: Date = new Date(),
): string | null {
	if (token.status !== 'active') return null;

	const ms = new Date(token.expires_at).getTime() - now.getTime();
	if (ms <= 0 || ms > EXPIRY_WARNING_DAYS * SECONDS_PER_DAY * 1000) return null;

	const units = [
		['day', SECONDS_PER_DAY * 1000],
		['hour', 3_600_000],
		['minute', 60_000],
	] as const;

	for (const [unit, size] of units) {
		const count = Math.floor(ms / size);
		if (count >= 1) {
			return `Expires in ${String(count)} ${unit}${count === 1 ? '' : 's'}`;
		}
	}

	return 'Expires in under a minute';
}

export function countExpiring(
	tokens: { status?: TokenStatus; expires_at: string }[],
	now: Date = new Date(),
): number {
	return tokens.filter((token) => expiryWarning(token, now) !== null).length;
}

// findDuplicateToken is the active token the form is about to repeat: same
// consumer, same description. The server makes one row per request and
// can't tell a retry from a second token on purpose (a rotation overlap),
// so the form only warns (alrayyes/hush-hush#711). A token the server calls
// revoked or expired doesn't count (#536), and nothing matches until both
// fields have a value.
export function findDuplicateToken<
	T extends { consumer: string; description: string; status?: TokenStatus },
>(tokens: T[], consumer: string, description: string): T | undefined {
	const wanted = description.trim();
	if (consumer === '' || wanted === '') return undefined;

	return tokens.find(
		(token) =>
			token.status === 'active' &&
			token.consumer === consumer &&
			token.description.trim() === wanted,
	);
}

// atLimit is whether an active token can't be extended any further but can
// still be rotated. The server decides: `extend` is simply missing from
// allowed_actions (#1352), so the browser works out no date or rule here.
export function atLimit(token: {
	status?: string;
	allowed_actions?: string[];
}): boolean {
	const actions = token.allowed_actions ?? [];

	return (
		token.status === 'active' &&
		actions.includes('rotate') &&
		!actions.includes('extend')
	);
}

// extendChoice is what the Extend dialog starts from and may not pass. The
// last day comes from the server's `extendable_until`; the browser only turns
// it into whole days from now. The default is 90 days, or 90 on top of what
// is left when more than 90 remain, held to the limit.
export function extendChoice(
	token: { expires_at: string; extendable_until?: string },
	now: Date = new Date(),
): { days: number; minDays: number; maxDays: number } {
	const dayMs = SECONDS_PER_DAY * 1000;
	const left = Math.max(
		0,
		Math.floor((new Date(token.expires_at).getTime() - now.getTime()) / dayMs),
	);
	const maxDays = token.extendable_until
		? Math.max(
				1,
				Math.floor(
					(new Date(token.extendable_until).getTime() - now.getTime()) / dayMs,
				),
			)
		: TTL_DAYS.max;
	const wanted = left <= 90 ? 90 : left + 90;
	// A day past what is left: anything shorter isn't an extension, and the
	// server answers it with a 409.
	const minDays = left + 1;

	return {
		days: Math.max(Math.min(wanted, maxDays), Math.min(minDays, maxDays)),
		minDays,
		maxDays,
	};
}

// expiringExtensions splits the tokens near expiry into the ones the server
// lets be extended and the ones at their limit, which can only be rotated.
// Both come from the server (`allowed_actions`, #1352); the clock only says
// which are near expiry.
export function expiringExtensions<
	T extends {
		status?: TokenStatus;
		expires_at: string;
		allowed_actions?: string[];
	},
>(tokens: T[], now: Date = new Date()): { extendable: T[]; atLimit: T[] } {
	const expiring = tokens.filter((token) => expiryWarning(token, now) !== null);

	return {
		extendable: expiring.filter((token) =>
			(token.allowed_actions ?? []).includes('extend'),
		),
		atLimit: expiring.filter((token) => atLimit(token)),
	};
}
