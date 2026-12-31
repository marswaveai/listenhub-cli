import {
	type VideoModelLimits,
	VIDEO_MODEL_HELP,
	VIDEO_RESOLUTION_HELP,
} from '../_shared/video-model-limits.js';
import {parseVideoMeta} from '../_shared/video-reference-metadata.js';

const standard: VideoModelLimits = {
	duration: {min: 4, max: 30},
	inputVideoDuration: {min: 2, max: 30},
	referenceImageMax: 30,
	referenceVideoMax: 10,
	referenceAudioMax: 10,
	lastFrameRequiresFirstFrame: true,
	referenceAudioRequiresVisual: false,
	resolutions: ['720p', '1080p', '4k'],
};
const profiles = new Map<string, VideoModelLimits>([
	['doubao-seedance-2-6', standard],
	[
		'doubao-seedance-2-6-flash',
		{
			...standard,
			referenceImageMax: 10,
			referenceVideoMax: 5,
			referenceAudioMax: 5,
			resolutions: ['720p', '1080p'],
		},
	],
]);

export const modelHelp = `${VIDEO_MODEL_HELP}, ${[...profiles.keys()].join(', ')}. See listenhub model list --type video`;
export const resolutionHelp = `${VIDEO_RESOLUTION_HELP}. Seedance 2.6: 720p, 1080p, 4k; Flash: 720p, 1080p`;
export const durationHelp = 'Output seconds. Seedance 2.6: 4-30 or -1 for automatic duration';
export const ratioHelp =
	'Aspect ratio: 16:9, 4:3, 1:1, 3:4, 9:16, 21:9; Seedance 2.6 defaults to adaptive';

function totalSeconds(values: Array<number | undefined>, flag: string) {
	let total = 0;
	for (const seconds of values) {
		if (seconds === undefined || !Number.isFinite(seconds) || seconds < 2 || seconds > 30) {
			throw new Error(`${flag} requires a duration of 2-30 seconds per clip`);
		}
		total += seconds;
	}
	if (total > 30) throw new Error(`${flag} exceeds 30 seconds in total`);
	return total;
}

export function validateSeedance26(options: {
	model?: string;
	resolution?: string;
	duration?: string | number;
	ratio?: string;
	inputVideoDuration?: string | number;
	hasVideoInput?: boolean;
	firstFrame?: string;
	referenceImageMeta: string[];
	referenceVideoMeta: string[];
	referenceAudio?: string[];
	referenceAudioDuration?: string[];
}) {
	const limits = profiles.get(options.model ?? '');
	const audio = options.referenceAudioDuration ?? [];
	if (!limits) {
		if (audio.length) throw new Error('--reference-audio-duration requires Seedance 2.6');
		return undefined;
	}
	if (options.resolution !== undefined && !limits.resolutions.includes(options.resolution)) {
		throw new Error(
			`--resolution must be one of ${limits.resolutions.join(', ')} for ${options.model}`,
		);
	}
	const seconds = Number(options.duration ?? 5);
	if (
		seconds !== -1 &&
		(!Number.isInteger(seconds) || seconds < limits.duration.min || seconds > limits.duration.max)
	) {
		throw new Error('--duration must be -1 or an integer from 4 to 30');
	}
	if (options.firstFrame && options.ratio !== undefined && options.ratio !== 'adaptive') {
		throw new Error('Seedance 2.6 frame mode requires --ratio adaptive');
	}
	if (
		options.referenceImageMeta.length > limits.referenceImageMax ||
		options.referenceVideoMeta.length > limits.referenceVideoMax
	) {
		throw new Error(
			`Maximum ${limits.referenceImageMax} reference images and ${limits.referenceVideoMax} reference videos allowed`,
		);
	}
	if (audio.length !== (options.referenceAudio?.length ?? 0)) {
		throw new Error('Specify one --reference-audio-duration per --reference-audio');
	}
	totalSeconds(audio.map(Number), '--reference-audio-duration');
	const videos = options.referenceVideoMeta.map(parseVideoMeta);
	const total = totalSeconds(
		videos.map((video) => video.duration),
		'--reference-video-meta',
	);
	if (options.hasVideoInput && !total)
		throw new Error('Seedance 2.6 requires --reference-video-meta with duration');
	if (
		options.inputVideoDuration !== undefined &&
		(!Number.isFinite(Number(options.inputVideoDuration)) ||
			Math.abs(Number(options.inputVideoDuration) - total) > 1e-8)
	) {
		throw new Error(
			'--input-video-duration must match the sum of --reference-video-meta durations',
		);
	}
	return {limits, videos};
}
