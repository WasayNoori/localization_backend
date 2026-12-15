// Mirrors the backend: language_voice_settings rows
// (GET /languages/voice-settings, PUT /languages/:lang/voice-settings) and
// GET /tts/options.
import type { VoiceSettings } from './tts-test';

export interface LanguageVoiceSettings {
	targetLanguage: string;
	voiceId: string;
	modelId: string;
	voiceSettings: VoiceSettings;
	updatedAt: string;
}

/** PUT body — every field optional; voiceId required the first time. */
export interface VoiceSettingsUpdate {
	voiceId?: string;
	modelId?: string;
	voiceSettings?: Partial<VoiceSettings>;
}

export interface TtsVoice {
	voiceId: string;
	name: string;
	category: string | null;
	labels: Record<string, string>;
	previewUrl: string | null;
}

export interface TtsModel {
	modelId: string;
	name: string;
	languages: string[];
}

export interface TtsOptions {
	voices: TtsVoice[];
	models: TtsModel[];
}
