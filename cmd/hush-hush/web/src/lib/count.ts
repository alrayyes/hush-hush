// countLabel is the line above a list: "77 secrets", or "4 of 77 secrets" when
// a filter narrows it. Pass `of` only while a filter is on.
export function countLabel(
	shown: number,
	noun: string,
	of?: number,
	plural = `${noun}s`,
): string {
	if (of === undefined) return `${shown} ${shown === 1 ? noun : plural}`;
	return `${shown} of ${of} ${of === 1 ? noun : plural}`;
}
