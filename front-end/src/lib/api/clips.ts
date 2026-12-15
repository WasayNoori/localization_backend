// One API client module per backend resource — thin wrapper, typed
// request/response, no logic beyond the HTTP call itself.
import { ApiError, apiFetch, seg } from './api-client';

/**
 * Clip audio bytes (streamed from Box by the backend). Fetched rather than
 * used as an <audio src> because the request needs the API key header.
 */
export async function fetchClipAudio(clipId: string): Promise<Blob> {
	const response = await apiFetch(`/clips/${seg(clipId)}/audio`);
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new ApiError(response.status, body?.message ?? `Audio request failed with status ${response.status}`);
	}
	return response.blob();
}
