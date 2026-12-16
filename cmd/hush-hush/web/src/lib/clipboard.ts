export const COPIED_MS = 1500;

// Copy-with-feedback shared by every page with a Copy button. `onChange`
// receives the key just copied, then null once COPIED_MS has passed; a
// newer copy replaces an older one and restarts the window. A rejected
// write reports nothing to onChange, so there's never a false "Copied";
// a caller that wants to say so passes onFailure, which gets the key and
// then null on the same schedule.
export function createCopier<K>(
	onChange: (copied: K | null) => void,
	onFailure?: (failed: K | null) => void,
) {
	let timer: ReturnType<typeof setTimeout> | undefined;

	function succeeded(key: K) {
		clearTimeout(timer);
		onChange(key);
		timer = setTimeout(() => onChange(null), COPIED_MS);
	}

	function failed(key: K) {
		clearTimeout(timer);
		onFailure?.(key);
		timer = setTimeout(() => onFailure?.(null), COPIED_MS);
	}

	return {
		async copy(key: K, text: string) {
			try {
				await navigator.clipboard.writeText(text);
			} catch {
				failed(key);

				return;
			}
			succeeded(key);
		},
		// For text that has to be fetched first. Safari and Firefox only allow a
		// write inside the click, so where ClipboardItem exists it gets the
		// pending text and the write starts at once; elsewhere the fetch comes
		// first. Nothing is fetched until this is called, and a failed fetch is
		// reported as a failure, never as a copy.
		async copyFrom(key: K, fetchText: () => Promise<string>) {
			try {
				if (typeof ClipboardItem === 'undefined') {
					await navigator.clipboard.writeText(await fetchText());
				} else {
					const text = fetchText().then(
						(value) => new Blob([value], { type: 'text/plain' }),
					);
					await navigator.clipboard.write([
						new ClipboardItem({ 'text/plain': text }),
					]);
				}
			} catch {
				failed(key);

				return;
			}
			succeeded(key);
		},
		dispose() {
			clearTimeout(timer);
		},
	};
}
