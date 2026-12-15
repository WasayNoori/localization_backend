import { listVoiceSettings, getTtsOptions } from '$lib/api/voice-settings';
import { loadOrError } from '$lib/api/load-error';

export async function load() {
	// Voice/model lists come from ElevenLabs — the page still works (typed ids) if they can't be fetched.
	const [settings, options] = await Promise.all([
		loadOrError(listVoiceSettings()),
		getTtsOptions().then(
			(o) => ({ ok: true as const, ...o }),
			(err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) })
		)
	]);
	return { settings, options };
}
