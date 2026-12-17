// Editable form state for one language's voice settings (Settings page).
// The page holds one per language and saves the changed ones together.
import type { VoiceSettings } from '../types/tts-test';
import type { LanguageVoiceSettings, VoiceSettingsUpdate } from '../types/voice-settings';

export const DEFAULT_MODEL = 'eleven_multilingual_v2';
const DEFAULTS: Required<VoiceSettings> = { stability: 0.5, similarityBoost: 0.75, style: 0, speed: 1, useSpeakerBoost: true };

export interface VoiceSettingsForm {
	voiceId: string;
	modelId: string;
	settings: Required<VoiceSettings>;
}

/** The form as the saved row would fill it (defaults when nothing is saved yet). */
export function formFromSaved(saved: LanguageVoiceSettings | null): VoiceSettingsForm {
	return {
		voiceId: saved?.voiceId ?? '',
		modelId: saved?.modelId ?? DEFAULT_MODEL,
		settings: { ...DEFAULTS, ...(saved?.voiceSettings ?? {}) } as Required<VoiceSettings>
	};
}

export function isFormChanged(form: VoiceSettingsForm, saved: LanguageVoiceSettings | null): boolean {
	return JSON.stringify(form) !== JSON.stringify(formFromSaved(saved));
}

export function toUpdate(form: VoiceSettingsForm): VoiceSettingsUpdate {
	return { voiceId: form.voiceId.trim(), modelId: form.modelId, voiceSettings: form.settings };
}
