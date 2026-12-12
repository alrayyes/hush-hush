// @vitest-environment jsdom
//
// The only spec in this project that needs a real `document` global -
// registerWebMCPTools reads document.modelContext directly, and every
// other *.spec.ts here tests pure functions under the default node
// environment.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ObjectMetadata } from './api';

const { listObjects, listVariants } = vi.hoisted(() => ({
	listObjects: vi.fn(),
	listVariants: vi.fn(),
}));

vi.mock('./api', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./api')>();

	return { ...actual, listObjects, listVariants };
});

afterEach(() => {
	delete document.modelContext;
	vi.resetAllMocks();
});

// A stand-in for an object's UUID id, which the API now returns on every object.
const uuid = (n: number) =>
	`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('registerWebMCPTools', () => {
	it('is a no-op when document.modelContext is undefined', async () => {
		const { registerWebMCPTools } = await import('./webmcp');

		await expect(registerWebMCPTools()).resolves.toBeUndefined();
		expect(listObjects).not.toHaveBeenCalled();
	});

	it('registers exactly list_objects and get_object_metadata', async () => {
		const registerTool = vi.fn().mockResolvedValue(undefined);
		document.modelContext = { registerTool };

		const { registerWebMCPTools } = await import('./webmcp');
		await registerWebMCPTools();

		expect(registerTool).toHaveBeenCalledTimes(2);
		const names = registerTool.mock.calls.map(([tool]) => tool.name);
		expect(names).toEqual(['list_objects', 'get_object_metadata']);
	});
});

describe('the list_objects tool', () => {
	it("calls listObjects with the caller's used_by filter", async () => {
		const registerTool = vi.fn().mockResolvedValue(undefined);
		document.modelContext = { registerTool };
		const objects: ObjectMetadata[] = [
			{ id: uuid(1), slug: 'a', used_by: ['homelab/vps-docker'], tags: [] },
		];
		listObjects.mockResolvedValue(objects);

		const { registerWebMCPTools } = await import('./webmcp');
		await registerWebMCPTools();

		const listTool = registerTool.mock.calls.find(
			([tool]) => tool.name === 'list_objects',
		)?.[0];
		const result = await listTool.execute({ used_by: 'homelab/vps-docker' });

		expect(listObjects).toHaveBeenCalledWith('homelab/vps-docker');
		expect(result).toEqual(objects);
	});

	it('asks for one name when the caller gives a slug', async () => {
		const registerTool = vi.fn().mockResolvedValue(undefined);
		document.modelContext = { registerTool };
		listVariants.mockResolvedValue([]);

		const { registerWebMCPTools } = await import('./webmcp');
		await registerWebMCPTools();

		const listTool = registerTool.mock.calls.find(
			([tool]) => tool.name === 'list_objects',
		)?.[0];
		await listTool.execute({ slug: 'a' });

		expect(listVariants).toHaveBeenCalledWith('a', undefined);
		expect(listObjects).not.toHaveBeenCalled();
	});

	it('surfaces an ApiError as a clear Error', async () => {
		const registerTool = vi.fn().mockResolvedValue(undefined);
		document.modelContext = { registerTool };
		listObjects.mockRejectedValue(
			new ApiError(401, 'missing or invalid bearer token or session'),
		);

		const { registerWebMCPTools } = await import('./webmcp');
		await registerWebMCPTools();

		const listTool = registerTool.mock.calls.find(
			([tool]) => tool.name === 'list_objects',
		)?.[0];

		await expect(listTool.execute({})).rejects.toThrow(
			'list_objects: missing or invalid bearer token or session',
		);
	});
});

describe('the get_object_metadata tool', () => {
	// The server ignores an empty slug filter, so asking with one would answer
	// with whichever secret comes first.
	it('treats an empty slug as unknown without asking', async () => {
		const registerTool = vi.fn().mockResolvedValue(undefined);
		document.modelContext = { registerTool };
		listVariants.mockReset();
		listVariants.mockResolvedValue([
			{ id: uuid(3), slug: 'someone_else', tags: [] },
		]);

		const { registerWebMCPTools } = await import('./webmcp');
		await registerWebMCPTools();
		const tool = registerTool.mock.calls.find(
			([t]) => t.name === 'get_object_metadata',
		)?.[0];

		await expect(tool.execute({ slug: '' })).rejects.toThrow('unknown object');
		expect(listVariants).not.toHaveBeenCalled();
	});

	it('resolves one object by slug asking for that name only', async () => {
		const registerTool = vi.fn().mockResolvedValue(undefined);
		document.modelContext = { registerTool };
		const objects: ObjectMetadata[] = [
			{
				id: uuid(2),
				slug: 'mattermost_deploy_webhook',
				description: 'prod deploy webhook',
				tags: [],
			},
		];
		listVariants.mockResolvedValue(objects);

		const { registerWebMCPTools } = await import('./webmcp');
		await registerWebMCPTools();

		const getTool = registerTool.mock.calls.find(
			([tool]) => tool.name === 'get_object_metadata',
		)?.[0];
		const result = await getTool.execute({
			slug: 'mattermost_deploy_webhook',
		});

		expect(listVariants).toHaveBeenCalledWith('mattermost_deploy_webhook');
		expect(listObjects).not.toHaveBeenCalled();
		expect(result).toEqual(objects[0]);
	});

	it('throws a clear error for an unknown slug', async () => {
		const registerTool = vi.fn().mockResolvedValue(undefined);
		document.modelContext = { registerTool };
		listVariants.mockResolvedValue([]);

		const { registerWebMCPTools } = await import('./webmcp');
		await registerWebMCPTools();

		const getTool = registerTool.mock.calls.find(
			([tool]) => tool.name === 'get_object_metadata',
		)?.[0];

		await expect(getTool.execute({ slug: 'does-not-exist' })).rejects.toThrow(
			'get_object_metadata: unknown object: does-not-exist',
		);
	});
});
