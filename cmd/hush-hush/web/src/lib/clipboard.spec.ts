import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCopier } from './clipboard';

describe('createCopier', () => {
	const writeText = vi.fn();

	beforeEach(() => {
		vi.useFakeTimers();
		writeText.mockReset().mockResolvedValue(undefined);
		vi.stubGlobal('navigator', { clipboard: { writeText } });
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('writes the text and reports the key as copied, then clears it after 1500ms', async () => {
		const onChange = vi.fn();
		const copier = createCopier<string>(onChange);

		await copier.copy('a', 'secret-text');

		expect(writeText).toHaveBeenCalledWith('secret-text');
		expect(onChange).toHaveBeenLastCalledWith('a');

		vi.advanceTimersByTime(1499);
		expect(onChange).toHaveBeenLastCalledWith('a');
		vi.advanceTimersByTime(1);
		expect(onChange).toHaveBeenLastCalledWith(null);
	});

	it('clears a copy at once when the next write fails, and the reverse', async () => {
		const onChange = vi.fn();
		const onFailure = vi.fn();
		const copier = createCopier<string>(onChange, onFailure);

		await copier.copy('a', 'x');
		writeText.mockRejectedValue(new Error('blocked'));
		await copier.copy('b', 'y');

		expect(onChange).toHaveBeenLastCalledWith(null);
		expect(onFailure).toHaveBeenLastCalledWith('b');

		writeText.mockResolvedValue(undefined);
		await copier.copy('c', 'z');

		expect(onFailure).toHaveBeenLastCalledWith(null);
		expect(onChange).toHaveBeenLastCalledWith('c');
	});

	it('shows the later press when an earlier write finishes last', async () => {
		let release: () => void = () => {};
		writeText.mockImplementationOnce(
			() => new Promise<void>((resolve) => (release = resolve)),
		);
		const onChange = vi.fn();
		const copier = createCopier<string>(onChange);

		const slow = copier.copy('a', 'x');
		await copier.copy('b', 'y');
		release();
		await slow;

		expect(onChange).toHaveBeenLastCalledWith('b');
		expect(onChange).not.toHaveBeenCalledWith('a');
	});

	it('reports nothing as copied when the write rejects', async () => {
		writeText.mockRejectedValue(new Error('blocked'));
		const onChange = vi.fn();

		await createCopier<string>(onChange).copy('a', 'x');

		expect(onChange).not.toHaveBeenCalled();
	});

	it('reports a rejected write through onFailure, then clears it like a copy', async () => {
		writeText.mockRejectedValue(new Error('blocked'));
		const onChange = vi.fn();
		const onFailure = vi.fn();
		const copier = createCopier<string>(onChange, onFailure);

		await copier.copy('a', 'x');

		expect(onFailure).toHaveBeenLastCalledWith('a');
		vi.advanceTimersByTime(1500);
		expect(onFailure).toHaveBeenLastCalledWith(null);
		expect(onChange).not.toHaveBeenCalled();
	});

	it('cancels the first timer when a second copy lands in the window', async () => {
		const onChange = vi.fn();
		const copier = createCopier<string>(onChange);

		await copier.copy('a', 'x');
		vi.advanceTimersByTime(1000);
		await copier.copy('b', 'y');
		vi.advanceTimersByTime(1000);

		expect(onChange).toHaveBeenLastCalledWith('b');
		vi.advanceTimersByTime(500);
		expect(onChange).toHaveBeenLastCalledWith(null);
		expect(onChange.mock.calls.filter(([key]) => key === null)).toHaveLength(1);
	});

	it('stops the pending timer on dispose', async () => {
		const onChange = vi.fn();
		const copier = createCopier<string>(onChange);

		await copier.copy('a', 'x');
		copier.dispose();
		vi.advanceTimersByTime(5000);

		expect(onChange).toHaveBeenCalledTimes(1);
	});

	describe('copyFrom', () => {
		it('fetches only when called, then writes the text and reports the key', async () => {
			const onChange = vi.fn();
			const fetchText = vi.fn().mockResolvedValue('sealed');
			const copier = createCopier<string>(onChange);

			expect(fetchText).not.toHaveBeenCalled();
			await copier.copyFrom('a', fetchText);

			expect(fetchText).toHaveBeenCalledTimes(1);
			expect(writeText).toHaveBeenCalledWith('sealed');
			expect(onChange).toHaveBeenLastCalledWith('a');
		});

		it('hands a ClipboardItem the pending text where the browser has one, so Safari keeps the click', async () => {
			const write = vi.fn().mockResolvedValue(undefined);
			class FakeItem {
				constructor(readonly items: Record<string, Promise<Blob>>) {}
			}
			vi.stubGlobal('ClipboardItem', FakeItem);
			vi.stubGlobal('navigator', { clipboard: { writeText, write } });
			const onChange = vi.fn();

			await createCopier<string>(onChange).copyFrom('a', async () => 'sealed');

			expect(write).toHaveBeenCalledTimes(1);
			const [[item]] = write.mock.calls[0] as [[FakeItem]];
			expect(await (await item.items['text/plain']).text()).toBe('sealed');
			expect(writeText).not.toHaveBeenCalled();
			expect(onChange).toHaveBeenLastCalledWith('a');
		});

		it('says it failed, never copied, when the fetch fails', async () => {
			const onChange = vi.fn();
			const onFailure = vi.fn();

			await createCopier<string>(onChange, onFailure).copyFrom(
				'a',
				async () => {
					throw new Error('offline');
				},
			);

			expect(writeText).not.toHaveBeenCalled();
			expect(onChange).not.toHaveBeenCalled();
			expect(onFailure).toHaveBeenLastCalledWith('a');
		});
	});
});
