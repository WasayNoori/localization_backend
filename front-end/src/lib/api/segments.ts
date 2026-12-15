// One API client module per backend resource — thin wrapper, typed
// request/response, no logic beyond the HTTP call itself.
import { apiJson, seg } from './api-client';
import type {
	EditSegmentTextResult,
	OverrideSegmentTranslationResult,
	RetranslateSegmentResult
} from '../types/localization';

/** Re-translates one segment with full-lesson context. Never touches its audio. */
export function retranslateSegment(segmentId: string, language: string): Promise<RetranslateSegmentResult> {
	return apiJson<RetranslateSegmentResult>(
		`/segments/${seg(segmentId)}/translations/${seg(language)}/retranslate`,
		{ method: 'POST' }
	);
}

/**
 * Stores a person's text as the segment's translation (no DeepL call); clears its
 * length warning. Sending the existing text back accepts it as is. Never touches audio.
 */
export function overrideSegmentTranslation(
	segmentId: string,
	language: string,
	translatedText: string
): Promise<OverrideSegmentTranslationResult> {
	return apiJson<OverrideSegmentTranslationResult>(`/segments/${seg(segmentId)}/translations/${seg(language)}`, {
		method: 'PUT',
		json: { translatedText }
	});
}

/**
 * Edits one segment's English in place (no re-parse). Flags that segment's translations
 * and clips in every language stale; translate/generate redo just those.
 */
export function editSegmentText(segmentId: string, text: string): Promise<EditSegmentTextResult> {
	return apiJson<EditSegmentTextResult>(`/segments/${seg(segmentId)}`, { method: 'PUT', json: { text } });
}
