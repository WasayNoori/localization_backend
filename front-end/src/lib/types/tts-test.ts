// Mirrors the backend's src/types/VoiceSettings.ts (repo root) and the
// POST /tts/test body/response contract (docs/endpoints-guide.md).

export interface VoiceSettings {
	/** 0–1. Higher = more consistent/monotone, lower = more expressive/variable. */
	stability: number;
	/** 0–1. How closely the output should match the source voice timbre. */
	similarityBoost: number;
	/** 0–1. Style exaggeration; 0 is cheapest and most predictable. Optional. */
	style?: number;
	/** Extra latency/compute for closer speaker match. */
	useSpeakerBoost?: boolean;
	/** 0.7–1.2. Playback speed multiplier. */
	speed?: number;
}

export interface TtsTestRequest {
	text: string;
	voiceId: string;
	modelId: string;
	voiceSettings: VoiceSettings;
	previousText?: string;
	nextText?: string;
	seed?: number;
	/** Max 3. Populate from a prior response's requestId to chain voice continuity. */
	previousRequestIds?: string[];
	outputFormat?: string;
}

/**
 * The live endpoint streams raw audio bytes back (Content-Type from
 * ElevenLabs, e.g. audio/mpeg) — not JSON. The ElevenLabs requestId comes
 * back in the x-request-id response header, not the body.
 */
export interface TtsTestResult {
	audioBlob: Blob;
	contentType: string;
	requestId: string | null;
}
