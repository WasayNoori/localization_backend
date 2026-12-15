// Ambiguous terms and the sense decided per segment.
import { ApiError, apiFetch, apiJson, seg } from './api-client';
import type { AmbiguousTerm, SaveTermInput, SegmentTermDecision, TermCheckResult, TermOutcome } from '../types/terms';

/** For endpoints that answer 204 No Content. */
async function apiNoContent(path: string, init: RequestInit & { json?: unknown }): Promise<void> {
	const { json, ...rest } = init;
	const headers = new Headers(rest.headers);
	if (json !== undefined) headers.set('Content-Type', 'application/json');
	const response = await apiFetch(path, { ...rest, headers, body: json !== undefined ? JSON.stringify(json) : rest.body });
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new ApiError(response.status, body?.message ?? body?.error ?? `Request failed with status ${response.status}`);
	}
}

export function listTerms(): Promise<AmbiguousTerm[]> {
	return apiJson<AmbiguousTerm[]>('/terms');
}

/** Creates (no termId) or replaces a term and its senses. */
export function saveTerm(input: SaveTermInput, termId?: string): Promise<AmbiguousTerm> {
	return termId
		? apiJson<AmbiguousTerm>(`/terms/${seg(termId)}`, { method: 'PUT', json: input })
		: apiJson<AmbiguousTerm>('/terms', { method: 'POST', json: input });
}

export function deleteTerm(termId: string): Promise<void> {
	return apiNoContent(`/terms/${seg(termId)}`, { method: 'DELETE' });
}

export function getLessonTerms(lessonId: string): Promise<SegmentTermDecision[]> {
	return apiJson<SegmentTermDecision[]>(`/lessons/${seg(lessonId)}/terms`);
}

/** Claude decides the sense where nothing is decided yet (recheck: Claude's earlier decisions too). */
export function checkLessonTerms(lessonId: string, recheck = false): Promise<TermCheckResult> {
	return apiJson<TermCheckResult>(`/lessons/${seg(lessonId)}/terms/check`, { method: 'POST', json: { recheck } });
}

/** A person's decision for one segment + term. */
export function setSegmentTerm(segmentId: string, termId: string, outcome: TermOutcome, senseId: string | null): Promise<void> {
	return apiNoContent(`/segments/${seg(segmentId)}/terms/${seg(termId)}`, { method: 'PUT', json: { outcome, senseId } });
}
