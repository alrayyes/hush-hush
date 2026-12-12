// What the help panel shows. One panel per app, so plain module state.
export const help = $state<{
	open: boolean;
	article: string | null;
	query: string;
}>({ open: false, article: null, query: '' });

export function openHelp(article: string | null) {
	help.article = article;
	help.query = '';
	help.open = true;
}
