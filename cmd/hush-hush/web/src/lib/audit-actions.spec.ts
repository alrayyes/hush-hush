import { expect, test } from 'vitest';
import { AUDIT_ACTIONS } from './api-limits.js';
import {
	ACTION_CHOICES,
	actionChoiceLabel,
	actionLabel,
	actionQuery,
	actionTone,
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

test('every action reads as a plain label, not its raw value', () => {
	expect(actionLabel('read')).toBe('Read');
	expect(actionLabel('create')).toBe('Created');
	expect(actionLabel('update')).toBe('Updated');
	expect(actionLabel('delete')).toBe('Deleted');
	expect(actionLabel('token_rotate')).toBe('Token rotated');
	expect(actionLabel('recovery_used')).toBe('Recovery phrase used');
});

test('every action the spec lists has its own label', () => {
	for (const action of AUDIT_ACTIONS) {
		expect(actionLabel(action)).not.toBe(action);
	}
});

test('reads are grey, writes that change a thing amber, removals red and creations blue', () => {
	expect(actionTone('read')).toBe('muted');
	expect(actionTone('create')).toBe('info');
	expect(actionTone('update')).toBe('warning');
	expect(actionTone('token_rotate')).toBe('warning');
	expect(actionTone('recovery_used')).toBe('warning');
	expect(actionTone('delete')).toBe('danger');
});

test('an action the page does not know keeps its raw value and a grey pill', () => {
	expect(actionLabel('brand_new')).toBe('brand_new');
	expect(actionTone('brand_new')).toBe('muted');
});
