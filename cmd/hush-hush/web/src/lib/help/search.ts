import { type Article, articles, blockText, plainText } from './articles.js';

export type Hit = { article: Article; snippet: string };

const words = (query: string) =>
	query.toLowerCase().split(/\s+/).filter(Boolean);

// Articles holding every word: the page's own first, then title matches.
export function search(query: string, current: string): Hit[] {
	const terms = words(query);
	if (terms.length === 0) return [];
	const matches = (text: string) => {
		const lower = text.toLowerCase();
		return terms.filter((term) => lower.includes(term)).length;
	};
	const rank = (a: Article) => (a.id === current ? 100 : 0) + matches(a.title);

	return articles
		.filter((a) => matches(plainText(a)) === terms.length)
		.sort((a, b) => rank(b) - rank(a))
		.map((a) => {
			const texts = a.blocks.filter((b) => !('h' in b)).map(blockText);
			const snippet = texts.sort((x, y) => matches(y) - matches(x))[0] ?? '';
			return { article: a, snippet };
		});
}

// text split into the parts that match a query word and the parts that don't.
export function marked(
	text: string,
	query: string,
): { text: string; hit: boolean }[] {
	const escaped = words(query).map((w) =>
		w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
	);
	if (escaped.length === 0) return [{ text, hit: false }];
	// A capturing split puts the matches at the odd indexes.
	return text
		.split(new RegExp(`(${escaped.join('|')})`, 'gi'))
		.map((part, i) => ({ text: part, hit: i % 2 === 1 }))
		.filter((part) => part.text !== '');
}
