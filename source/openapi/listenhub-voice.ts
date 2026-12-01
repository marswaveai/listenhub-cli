import {Option, type Command} from 'commander';
import type {
	OpenAPICreateListenHubVoiceParams,
	OpenAPIListenHubVoiceTaskDetail,
	OpenAPIListListenHubVoiceTasksParams,
	OpenAPIListenHubVoiceTaskStatus,
} from '@marswave/listenhub-sdk';
import {handleError, printDetail, printJson, printTable} from '../_shared/output.js';
import {getOpenAPIClient} from './client.js';
import {pollOpenAPI} from './polling.js';

// ListenHub Voice — end-to-end audio generation (text / reference voices /
// image/video → audio, translation and separation). Authenticates with an OpenAPI key (lh_sk_…) against the
// /openapi base. Async: create a task, then poll GET /v1/listenhub-voice/tasks/:id.
// Generation, task reads and output recovery are exposed;
// /voices and /estimate-credits are intentionally not surfaced.

type WaitOptions = {wait: boolean; timeout: string; json: boolean};

type VoiceTask = OpenAPIListenHubVoiceTaskDetail & {
	mode?: string;
	billableDuration?: number;
	retryableOutput?: boolean;
	outputs?: Array<{type: string; url: string; format: string; name?: string}>;
};

function printVoiceDetail(task: VoiceTask): void {
	printDetail('ListenHub Voice task', [
		['Task ID', task.id],
		['Status', task.status],
		['Model', task.model],
		['Mode', task.mode],
		['Billing seconds', task.billableDuration],
		['Audio URL', task.audioUrl ?? '-'],
		['Duration', task.audioDuration ? `${task.audioDuration}s` : '-'],
		['Credits charged', task.creditCharged],
		['Credits refunded', task.creditRefunded || undefined],
		['Error', task.errorMessage],
		[
			'Recover files',
			task.retryableOutput ? 'Use listenhub-voice retry with this task ID' : undefined,
		],
	]);
	for (const [index, output] of (task.outputs ?? []).entries()) {
		console.log(
			`  Output ${index + 1} (${output.name || output.type}, ${output.format}): ${output.url}`,
		);
	}
}

async function emitTask(taskId: string, options: WaitOptions): Promise<void> {
	const client = await getOpenAPIClient();
	if (!options.wait) {
		if (options.json) {
			printJson({taskId});
		} else {
			console.log(`✓ ListenHub Voice task submitted: ${taskId}`);
		}

		return;
	}

	const task = await pollOpenAPI<OpenAPIListenHubVoiceTaskDetail>({
		getStatus: async () => client.getListenHubVoiceTask(taskId),
		isDone: (r) => r.status === 'success',
		isFailed: (r) => r.status === 'failed',
		getErrorMessage: (r) => r.errorMessage ?? 'ListenHub Voice generation failed',
		options: {timeout: Number(options.timeout), label: 'Generating audio', json: options.json},
	});

	if (options.json) {
		printJson(task);
	} else {
		printVoiceDetail(task);
	}
}

export function register(openapi: Command) {
	const voice = openapi
		.command('listenhub-voice')
		.description('Audio creation, video sound/translation and audio separation');

	voice
		.command('generate')
		.description('Create audio or process a source video/audio file')
		.addOption(
			new Option('--mode <mode>', 'Creation mode')
				.choices(['create', 'reference_video', 'dubbing', 'separate'])
				.default('create'),
		)
		.addOption(
			new Option(
				'--model <model>',
				'Audio model; use 1.0 for pure sound effects or Ogg/Opus/PCM references',
			)
				.choices(['listenhub-voice-1.5', 'listenhub-voice-1.0'])
				.default('listenhub-voice-1.5'),
		)
		.option(
			'--text <text>',
			'Script (max 1400 chars); required except dubbing, where text must be omitted',
		)
		.option(
			'--voice <spec...>',
			'Voice(s), up to 6 on 1.5 or 3 on 1.0. Each: "speaker:<voiceType>" (official preset, single-voice only) or "reference:<url>" (custom reference audio). Repeat or space-separate for multi-voice',
		)
		.option(
			'--image-url <url>',
			'Reference image URL for image→audio (mutually exclusive with --voice)',
		)
		.option(
			'--video-url <url>',
			'MP4/MOV video URL for reference_video or dubbing (4–360s, up to 200 MB)',
		)
		.option('--source-audio-url <url>', 'WAV/MP3 URL for separate (2–360s, up to 90 MB)')
		.option('--target-language <code>', 'Target language for dubbing, e.g. en or zh')
		.option(
			'--subtitle-url <url>',
			'Custom UTF-8 SRT URL for dubbing; mutually exclusive with --glossaries',
		)
		.option('--glossaries <json>', 'JSON array of {source,target} translation pairs')
		.addOption(
			new Option('--dialogue-enhancement <level>', 'Dubbing voice enhancement').choices([
				'off',
				'low',
				'medium',
				'high',
			]),
		)
		.addOption(
			new Option('--include <outputs...>', 'Video/subtitle outputs').choices([
				'video_url',
				'subtitles.srt',
				'subtitles.jsonl',
				'subtitles_source.srt',
				'subtitles_source.jsonl',
			]),
		)
		.option(
			'--sample-rate <hz>',
			'Sample rate: 8000/16000/24000/32000/44100/48000; Opus requires 48000',
		)
		.option('--speech-rate <n>', 'Speech rate [-50, 100] (create/reference_video only)')
		.option('--loudness-rate <n>', 'Loudness rate [-50, 100]')
		.option('--pitch-rate <n>', 'Pitch rate [-12, 12]')
		.option('--format <fmt>', 'Output format: mp3 (default), wav, pcm, ogg_opus')
		.option('--duration-hint <seconds>', 'Target duration hint: 1–360s on 1.5, 1–110s on 1.0')
		.option('--watermark', 'Add audio watermark', false)
		.option('--no-wait', 'Return immediately without polling')
		.option('--timeout <seconds>', 'Polling timeout', '300')
		.option('-j, --json', 'Output JSON', false)
		.action(
			async (
				options: WaitOptions & {
					text?: string;
					mode: string;
					videoUrl?: string;
					sourceAudioUrl?: string;
					targetLanguage?: string;
					subtitleUrl?: string;
					glossaries?: string;
					dialogueEnhancement?: string;
					include?: string[];
					sampleRate?: string;
					model: string;
					voice?: string[];
					imageUrl?: string;
					speechRate?: string;
					loudnessRate?: string;
					pitchRate?: string;
					format?: string;
					durationHint?: string;
					watermark: boolean;
				},
			) => {
				try {
					if (options.mode === 'dubbing' ? options.text !== undefined : !options.text?.trim()) {
						throw new Error(
							options.mode === 'dubbing'
								? 'Omit --text for dubbing'
								: '--text is required for this mode',
						);
					}
					if (options.model === 'listenhub-voice-1.0' && options.mode !== 'create') {
						throw new Error('Video modes and separation require listenhub-voice-1.5');
					}
					if (['reference_video', 'dubbing'].includes(options.mode) && !options.videoUrl) {
						throw new Error('--video-url is required for this mode');
					}
					if (options.mode === 'separate' && !options.sourceAudioUrl) {
						throw new Error('--source-audio-url is required for separate');
					}
					if (options.mode === 'dubbing' && !options.targetLanguage) {
						throw new Error('--target-language is required for dubbing');
					}
					if (options.subtitleUrl && options.glossaries) {
						throw new Error('--subtitle-url and --glossaries are mutually exclusive');
					}
					const glossaries: unknown = options.glossaries
						? JSON.parse(options.glossaries)
						: undefined;
					if (
						glossaries !== undefined &&
						(!Array.isArray(glossaries) ||
							glossaries.some(
								(pair) =>
									!pair || typeof pair.source !== 'string' || typeof pair.target !== 'string',
							))
					) {
						throw new Error('--glossaries must be a JSON array of {source,target} pairs');
					}
					if (options.voice && options.imageUrl) {
						throw new Error('--voice and --image-url are mutually exclusive');
					}

					const voices = (options.voice ?? []).map((spec) => {
						const idx = spec.indexOf(':');
						const kind = idx === -1 ? '' : spec.slice(0, idx);
						const value = idx === -1 ? '' : spec.slice(idx + 1);
						if (kind === 'speaker' && value) {
							return {type: 'speaker' as const, id: value};
						}

						if (kind === 'reference' && value) {
							return {type: 'reference' as const, url: value};
						}

						throw new Error(
							`Invalid --voice "${spec}". Use "speaker:<voiceType>" or "reference:<url>"`,
						);
					});

					const audioConfig: NonNullable<OpenAPICreateListenHubVoiceParams['audioConfig']> & {
						sampleRate?: number;
					} = {};
					if (options.sampleRate !== undefined) audioConfig.sampleRate = Number(options.sampleRate);
					if (options.speechRate !== undefined) audioConfig.speechRate = Number(options.speechRate);
					if (options.loudnessRate !== undefined)
						audioConfig.loudnessRate = Number(options.loudnessRate);
					if (options.pitchRate !== undefined) audioConfig.pitchRate = Number(options.pitchRate);
					if (options.format)
						audioConfig.format = options.format as NonNullable<
							OpenAPICreateListenHubVoiceParams['audioConfig']
						>['format'];

					const params = {
						...(options.model === 'listenhub-voice-1.0' && {model: options.model}),
						...(options.text !== undefined && {text: options.text}),
						...(options.mode !== 'create' && {mode: options.mode}),
						...(options.videoUrl && {video: {url: options.videoUrl}}),
						...(options.sourceAudioUrl && {sourceAudio: {url: options.sourceAudioUrl}}),
						...((options.targetLanguage ||
							options.subtitleUrl ||
							glossaries ||
							options.dialogueEnhancement) && {
							dubbing: {
								targetLanguage: options.targetLanguage,
								...(options.subtitleUrl && {
									customSubtitle: {format: 'srt', url: options.subtitleUrl},
								}),
								...(glossaries && {glossaries}),
								...(options.dialogueEnhancement && {
									dialogueEnhancement: options.dialogueEnhancement,
								}),
							},
						}),
						...(options.include && {include: options.include}),
						...(voices.length > 0 && {voices}),
						...(options.imageUrl && {image: {url: options.imageUrl}}),
						...(Object.keys(audioConfig).length > 0 && {audioConfig}),
						...(options.durationHint !== undefined && {durationHint: Number(options.durationHint)}),
						...(options.watermark && {watermark: true}),
					};

					const client = await getOpenAPIClient();
					const {taskId} = await client.createListenHubVoice(
						params as OpenAPICreateListenHubVoiceParams,
					);
					await emitTask(taskId, options);
				} catch (error) {
					handleError(error, options.json);
				}
			},
		);

	voice
		.command('retry <taskId>')
		.description('Recover already-generated files on the same task; does not regenerate')
		.option('--no-wait', 'Return immediately without polling')
		.option('--timeout <seconds>', 'Polling timeout', '300')
		.option('-j, --json', 'Output JSON', false)
		.action(async (taskId: string, options: WaitOptions) => {
			try {
				const client = await getOpenAPIClient();
				const transport = (
					client as unknown as {
						api?: {post(path: string): {json(): Promise<unknown>}};
					}
				).api;
				if (typeof transport?.post !== 'function') {
					throw new Error('Installed ListenHub SDK does not support output recovery');
				}
				await transport.post(`v1/listenhub-voice/tasks/${encodeURIComponent(taskId)}/retry`).json();
				await emitTask(taskId, options);
			} catch (error) {
				handleError(error, options.json);
			}
		});

	voice
		.command('tasks')
		.description('List your ListenHub Voice tasks, newest first')
		.option('--page <n>', 'Page number', '1')
		.option('--page-size <n>', 'Page size (max 100)', '20')
		.option(
			'--status <status>',
			'Filter by status: pending, generating, uploading, success, failed',
		)
		.option('--keyword <text>', 'Filter by keyword')
		.option('-j, --json', 'Output JSON', false)
		.action(
			async (options: {
				page: string;
				pageSize: string;
				status?: string;
				keyword?: string;
				json: boolean;
			}) => {
				try {
					const params: OpenAPIListListenHubVoiceTasksParams = {
						page: Number(options.page),
						pageSize: Number(options.pageSize),
						...(options.status && {status: options.status as OpenAPIListenHubVoiceTaskStatus}),
						...(options.keyword && {keyword: options.keyword}),
					};
					const client = await getOpenAPIClient();
					const result = await client.listListenHubVoiceTasks(params);
					if (options.json) {
						printJson(result);
						return;
					}

					printTable(
						['Task ID', 'Status', 'Duration', 'Credits', 'Created'],
						result.items.map((t) => [
							t.id,
							t.status,
							t.audioDuration ? `${t.audioDuration}s` : '-',
							String(t.creditCharged),
							new Date(t.createdAt).toISOString(),
						]),
					);
					console.log(`\nPage ${result.page} · ${result.items.length}/${result.total} tasks`);
				} catch (error) {
					handleError(error, options.json);
				}
			},
		);

	voice
		.command('task <taskId>')
		.description('Get a ListenHub Voice task detail / poll until done')
		.option('--wait', 'Poll until the task reaches a terminal state', false)
		.option('--timeout <seconds>', 'Polling timeout', '300')
		.option('-j, --json', 'Output JSON', false)
		.action(async (taskId: string, options: {wait: boolean; timeout: string; json: boolean}) => {
			try {
				const client = await getOpenAPIClient();
				if (options.wait) {
					const task = await pollOpenAPI<OpenAPIListenHubVoiceTaskDetail>({
						getStatus: async () => client.getListenHubVoiceTask(taskId),
						isDone: (r) => r.status === 'success',
						isFailed: (r) => r.status === 'failed',
						getErrorMessage: (r) => r.errorMessage ?? 'ListenHub Voice generation failed',
						options: {
							timeout: Number(options.timeout),
							label: 'Generating audio',
							json: options.json,
						},
					});
					if (options.json) printJson(task);
					else printVoiceDetail(task);
					return;
				}

				const task = await client.getListenHubVoiceTask(taskId);
				if (options.json) printJson(task);
				else printVoiceDetail(task);
			} catch (error) {
				handleError(error, options.json);
			}
		});
}
