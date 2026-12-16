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
