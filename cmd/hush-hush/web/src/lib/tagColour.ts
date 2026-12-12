// The dot beside a tag (alrayyes/hush-hush#1248). The colour comes from the
// name alone, so it survives reloads with nothing stored. It only helps the
// eye: the name is always written next to it, so two tags may share one.
export const TAG_DOTS = [
	'bg-tag-blue',
	'bg-tag-amber',
	'bg-tag-green',
	'bg-tag-purple',
	'bg-tag-pink',
	'bg-tag-orange',
] as const;

export function tagDot(tag: string): (typeof TAG_DOTS)[number] {
	let hash = 0;
	for (const char of tag) {
		hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
	}
	return TAG_DOTS[hash % TAG_DOTS.length];
}
