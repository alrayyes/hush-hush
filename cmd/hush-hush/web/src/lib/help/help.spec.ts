import { describe, expect, it } from 'vitest';
import { articles, pageArticle, plainText } from './articles.js';
import { marked, search } from './search.js';

describe('help articles', () => {
	it('covers every area', () => {
		for (const id of [
			'getting-started',
			'secrets',
			'fetching',
			'consumers',
			'tokens',
			'sealed-values',
			'recovery-phrase',
			'audit-log',
			'settings',
			'troubleshooting',
		]) {
			expect(articles.map((a) => a.id)).toContain(id);
		}
	});

	it('leaves out server setup, MCP, the API and design records', () => {
		const text = articles.map(plainText).join(' ');
		expect(text).not.toMatch(
			/\bMCP\b|\bAPI reference|\bADR\b|PUBLIC_URL|DB_PATH|docker|hush-hush token issue/i,
		);
	});

	it.each([
		['/', 'secrets'],
		['/secrets/db_password', 'fetching'],
		['/consumers', 'consumers'],
		['/audit-log', 'audit-log'],
		['/settings', 'settings'],
	])('opens the article for %s', (path, id) => {
		expect(pageArticle(path)).toBe(id);
	});
});

describe('search', () => {
	it('finds articles holding every word, the current page first', () => {
		const hits = search('token', 'settings');
		expect(hits[0]?.article.id).toBe('settings');
		expect(hits.map((h) => h.article.id)).toContain('tokens');
		expect(search('token zzz', 'settings')).toEqual([]);
	});

	it('returns nothing for a blank query', () => {
		expect(search('  ', 'secrets')).toEqual([]);
	});

	it('marks the matched words and nothing else', () => {
		expect(marked('A Token and a (token)', 'token (')).toEqual([
			{ text: 'A ', hit: false },
			{ text: 'Token', hit: true },
			{ text: ' and a ', hit: false },
			{ text: '(', hit: true },
			{ text: 'token', hit: true },
			{ text: ')', hit: false },
		]);
	});
});
