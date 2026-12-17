// One API client module per backend resource — thin wrapper, typed
// request/response, no logic beyond the HTTP call itself.
import { apiJson } from './api-client';
import type { Dashboard, TtsUsage } from '../types/dashboard';

/** Home page data: jobs across courses, attention items, per-course language state. */
export function getDashboard(): Promise<Dashboard> {
	return apiJson<Dashboard>('/dashboard');
}

/** ElevenLabs quota for the billing period (cached 60s by the backend; 502 if ElevenLabs is down). */
export function getTtsUsage(): Promise<TtsUsage> {
	return apiJson<TtsUsage>('/tts/usage');
}
