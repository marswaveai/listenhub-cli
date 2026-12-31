import {createServer} from 'node:http';
import {once} from 'node:events';
import {Command} from 'commander';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {register as registerModel} from '../../source/model/_cli.js';
import {register as registerVideo} from '../../source/openapi/video.js';

const model = 'doubao-seedance-2-6';
const flash = model + '-flash';
const items = [{id: model, displayName: 'Seedance 2.6', type: 'video', limits: {available: true}}];
const requests: Array<{url: URL; auth: boolean; body: unknown}> = [];
const server = createServer(async (request, response) => {
	const url = new URL(request.url!, 'http://localhost');
	let raw = '';
	request.setEncoding('utf8');
	for await (const chunk of request) raw += chunk;
	requests.push({
		url,
		auth: Boolean(request.headers.authorization),
		body: raw ? JSON.parse(raw) : undefined,
	});
	response.setHeader('Content-Type', 'application/json');
	response.end(
		JSON.stringify({
			code: 0,
			data: request.method === 'GET' ? {items} : {taskId: '6a2016607ebd26d050c585ca', credits: 50},
		}),
	);
});

beforeEach(async () => {
	requests.length = 0;
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('Missing test server address');
	const base = `http://127.0.0.1:${address.port}`;
	vi.stubEnv('XDG_CONFIG_HOME', '/dev/null');
	vi.stubEnv('LISTENHUB_API_URL', base + '/api');
	vi.stubEnv('LISTENHUB_OPENAPI_URL', base + '/openapi');
	vi.stubEnv('LISTENHUB_API_KEY', 'test-only');
	vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	server.close();
	await once(server, 'close');
});

async function run(...args: string[]) {
	const program = new Command();
	registerModel(program);
	registerVideo(program.command('openapi'));
	await program.parseAsync([...args, '--json'], {from: 'user'});
}

it('queries the live OpenAPI catalog without credentials and preserves limits', async () => {
	await run('model', 'list', '--type', 'video');
	expect(requests[0]!.url.pathname).toBe('/api/v1/models');
	expect(Object.fromEntries(requests[0]!.url.searchParams)).toEqual({
		visibility: 'openapi',
		type: 'video',
	});
	expect(requests[0]!.auth).toBe(false);
	expect(console.log).toHaveBeenCalledWith(JSON.stringify({items}, null, 2));
});

it('sends 2.6 automatic duration and per-asset metadata in content', async () => {
	await run(
		'openapi',
		'video',
		'create',
		'--model',
		model,
		'--prompt',
		'snow',
		'--duration',
		'-1',
		'--resolution',
		'4k',
		'--reference-video',
		'https://example.org/v.mp4',
		'--reference-video-meta',
		'1280x720:17.5',
		'--reference-audio',
		'https://example.org/a.mp3',
		'--reference-audio-duration',
		'5',
		'--no-wait',
	);
	expect(requests[0]!.url.pathname).toBe('/openapi/v1/video-generation/generate');
	expect(requests[0]!.body).toMatchObject({
		model,
		resolution: '4k',
		duration: -1,
		content: [
			{type: 'text', text: 'snow'},
			{video_url: {url: 'https://example.org/v.mp4', duration: 17.5, width: 1280, height: 720}},
			{audio_url: {url: 'https://example.org/a.mp3', duration: 5}},
		],
	});
});

it('estimates Flash with individual video durations and adaptive ratio', async () => {
	await run(
		'openapi',
		'video',
		'estimate',
		'--model',
		flash,
		'--resolution',
		'1080p',
		'--ratio',
		'adaptive',
		'--duration',
		'30',
		'--reference-video-meta',
		'1280x720:6.5',
	);
	expect(requests[0]!.url.pathname).toBe('/openapi/v1/video-generation/estimate-credits');
	expect(requests[0]!.body).toMatchObject({
		model: flash,
		ratio: 'adaptive',
		duration: 30,
		referenceVideos: [{duration: 6.5}],
	});
});

it.each([
	['--resolution', '720p', '--duration', '5', '--input-video-duration', 'oops'],
	[
		'--resolution',
		'720p',
		'--duration',
		'5',
		'--reference-video-meta',
		'1280x720:16',
		'--reference-video-meta',
		'1280x720:15',
	],
	['--resolution', '4k', '--duration', '5'],
	['--resolution', '720p', '--duration', '31'],
	['--resolution', '720p', '--duration', '5', '--reference-video-meta', '1280x720'],
	[
		'--resolution',
		'720p',
		'--duration',
		'5',
		...Array<string[]>(6).fill(['--reference-video-meta', '1280x720:3']).flat(),
	],
])('rejects invalid Flash estimates before submission %s %s', async (...args) => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(process, 'exit').mockImplementation(() => {
		throw new Error('exit');
	});
	await expect(run('openapi', 'video', 'estimate', '--model', flash, ...args)).rejects.toThrow(
		'exit',
	);
	expect(requests).toHaveLength(0);
});
