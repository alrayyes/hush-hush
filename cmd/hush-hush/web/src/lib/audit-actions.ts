import type { AuditAction } from './api.js';
import { AUDIT_ACTIONS } from './api-limits.js';

// The Action menu's one choice that isn't a single action: everything but
// reads, sent as not_action=read so it keeps covering actions added later.
export const EXCEPT_READS = 'except-reads';

export const ACTION_CHOICES: { value: string; label: string }[] = [
	{ value: EXCEPT_READS, label: 'Everything except reads' },
	...AUDIT_ACTIONS.map((action) => ({ value: action, label: action })),
];

export function actionChoiceLabel(choice: string): string {
	return ACTION_CHOICES.find((c) => c.value === choice)?.label ?? choice;
}

// actionQuery turns the menu's choice into the audit-log query's own
// parameters: nothing for any action.
export function actionQuery(choice: string): {
	action?: AuditAction[];
	not_action?: AuditAction[];
} {
	if (choice === '') return {};
	if (choice === EXCEPT_READS) return { not_action: ['read'] };

	return { action: [choice as AuditAction] };
}

const ACTION_LABELS: Record<string, string> = {
	create: 'Created',
	read: 'Read',
	update: 'Updated',
	delete: 'Deleted',
	token_create: 'Token created',
	token_rotate: 'Token rotated',
	token_extend: 'Token extended',
	token_revoke: 'Token revoked',
	token_purge: 'Token purged',
	recovery_used: 'Recovery phrase used',
	recovery_phrase_replaced: 'Recovery phrase replaced',
};

export type ActionTone = 'muted' | 'info' | 'warning' | 'danger';

const ACTION_TONES: Record<string, ActionTone> = {
	create: 'info',
	token_create: 'info',
	update: 'warning',
	token_rotate: 'warning',
	token_extend: 'warning',
	recovery_used: 'warning',
	recovery_phrase_replaced: 'warning',
	delete: 'danger',
	token_revoke: 'danger',
	token_purge: 'danger',
};

// How an action reads on a pill: a plain label, and the raw value for one
// this page predates.
export function actionLabel(action: string): string {
	return ACTION_LABELS[action] ?? action;
}

// Grey for a read, blue for a creation, amber for a change, red for a removal.
export function actionTone(action: string): ActionTone {
	return ACTION_TONES[action] ?? 'muted';
}
