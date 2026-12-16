import { expect, test } from 'vitest';
import {
	ACTION_CHOICES,
	actionChoiceLabel,
	actionQuery,
	EXCEPT_READS,
} from './audit-actions.js';

test('no choice asks for no filter', () => {
	expect(actionQuery('')).toEqual({});
});

test('an action asks for that action only', () => {
	expect(actionQuery('delete')).toEqual({ action: ['delete'] });
});

test('everything except reads asks for not_action read', () => {
	expect(actionQuery(EXCEPT_READS)).toEqual({ not_action: ['read'] });
});

test('the choices are everything except reads, then every action the spec lists', () => {
	expect(ACTION_CHOICES[0]).toEqual({
		value: EXCEPT_READS,
		label: 'Everything except reads',
	});
	expect(ACTION_CHOICES.slice(1).map((c) => c.value)).toEqual([
		'create',
		'read',
		'update',
		'delete',
		'token_create',
		'token_rotate',
		'token_extend',
		'token_revoke',
		'token_purge',
		'recovery_used',
		'recovery_phrase_replaced',
	]);
});

test('a choice is labelled for people, an action by its own name', () => {
	expect(actionChoiceLabel(EXCEPT_READS)).toBe('Everything except reads');
	expect(actionChoiceLabel('token_rotate')).toBe('token_rotate');
});
