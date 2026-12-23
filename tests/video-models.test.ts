import {Command} from 'commander';
import {describe, expect, it} from 'vitest';
import {register as registerVideo} from '../source/video/_cli.js';
import {register as registerLabnana} from '../source/labnana/_cli.js';
import {register as registerOpenAPI} from '../source/openapi/video.js';

function command(path: string) {
	const root = new Command();
	registerVideo(root);
	registerLabnana(root);
	registerOpenAPI(root.command('openapi'));
	return path.split(' ').reduce((parent, name) => {
		const child = parent.commands.find((cmd) => cmd.name() === name);
		if (!child) throw new Error(`Unknown command: ${path}`);
		return child;
	}, root);
}

describe('video model selection', () => {
	it.each(['video create', 'labnana video create'])('defaults %s to Wan 3.0', (path) => {
		expect(command(path).opts().model).toBe('wan3.0-video');
	});

	it('leaves the OpenAPI default to the server', () => {
		expect(command('openapi video create').opts().model).toBeUndefined();
	});

	it.each([
		'video create',
		'video estimate',
		'labnana video create',
		'openapi video create',
		'openapi video estimate',
	])('rejects retired models before running %s', (path) => {
		const cmd = command(path)
			.exitOverride()
			.configureOutput({writeErr: () => {}});
		expect(cmd.helpInformation()).not.toMatch(/happyhorse|--audio-setting/i);
		expect(() => cmd.parseOptions(['--model', 'happyhorse'])).toThrow(/happyhorse.*retired/i);
		for (const model of ['happywan', 'happywan-prime', 'wan3.0-video-prime']) {
			cmd.parseOptions(['--model', model]);
			expect(cmd.opts().model).toBe(model);
		}
	});
});
