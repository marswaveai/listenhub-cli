import type {Command} from 'commander';
import {ListenHubClient} from '@marswave/listenhub-sdk';
import {resolveApiBaseURL} from '../_shared/domain.js';
import {handleError, printJson, printTable} from '../_shared/output.js';

type Model = {
	id: string;
	displayName: string;
	type: string;
	limits?: {available?: boolean};
};

export function register(program: Command) {
	program
		.command('model')
		.description('OpenAPI model catalog')
		.command('list')
		.description('List live OpenAPI models without an API key')
		.option('--type <type>', 'Filter by type, e.g. video, image, speech or music')
		.option('-j, --json', 'Include all capabilities, limits and pricing', false)
		.action(async (options: {type?: string; json: boolean}) => {
			try {
				const baseURL = resolveApiBaseURL();
				const client = new ListenHubClient(baseURL ? {baseURL} : {});
				const searchParams = new URLSearchParams({visibility: 'openapi'});
				if (options.type !== undefined) searchParams.set('type', options.type);
				const catalog = await client.api.get('v1/models', {searchParams}).json<{items: Model[]}>();
				if (!Array.isArray(catalog.items)) throw new Error('Invalid model catalog response');
				if (options.json) return printJson(catalog);
				printTable(
					['Type', 'Model ID', 'Name', 'Available'],
					catalog.items.map((item) => [
						item.type,
						item.id,
						item.displayName,
						String(item.limits?.available ?? '-'),
					]),
				);
			} catch (error) {
				handleError(error, options.json);
			}
		});
}
