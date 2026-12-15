// One API client module per backend resource — thin wrapper, typed
// request/response, no logic beyond the HTTP call itself.
import { apiFetch } from './api-client';
import type { TtsTestRequest, TtsTestResult } from '../types/tts-test';

export class TtsTestError extends Error {
	constructor(
		public readonly status: number,
		message: string
	) {
		super(message);
		this.name = 'TtsTestError';
	}
}

export async function postTtsTest(request: TtsTestRequest): Promise<TtsTestResult> {
	const response = await apiFetch('/tts/test', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(request)
	});

	if (!response.ok) {
		const body = await response.json().catch(() => null);
		const message =
			body?.message ?? body?.error ?? `Request failed with status ${response.status}`;
		throw new TtsTestError(response.status, message);
	}

	const audioBlob = await response.blob();
	return {
		audioBlob,
		contentType: response.headers.get('content-type') ?? 'application/octet-stream',
		requestId: response.headers.get('x-request-id')
	};
}
