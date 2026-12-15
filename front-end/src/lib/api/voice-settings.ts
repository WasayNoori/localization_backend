// One API client module per backend resource — thin wrapper, typed
// request/response, no logic beyond the HTTP call itself.
import { apiJson, seg } from './api-client';
import type { LanguageVoiceSettings, TtsOptions, VoiceSettingsUpdate } from '../types/voice-settings';

export function listVoiceSettings(): Promise<LanguageVoiceSettings[]> {
	return apiJson<LanguageVoiceSettings[]>('/languages/voice-settings');
}

export function saveVoiceSettings(language: string, update: VoiceSettingsUpdate): Promise<LanguageVoiceSettings> {
	return apiJson<LanguageVoiceSettings>(`/languages/${seg(language)}/voice-settings`, { method: 'PUT', json: update });
}

/** Voices and text-to-speech models on the ElevenLabs account. */
export function getTtsOptions(): Promise<TtsOptions> {
	return apiJson<TtsOptions>('/tts/options');
}
