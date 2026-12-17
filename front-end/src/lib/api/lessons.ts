import type { SplitType } from '../types/catalog';
// One API client module per backend resource — thin wrapper, typed
// request/response, no logic beyond the HTTP call itself.
import { apiJson, seg } from './api-client';
import type {
	GenerateLocalizationResult,
	LessonLocalization,
	ParseLessonResult,
	TranslateLessonResult
} from '../types/localization';

export function getLessonLocalization(lessonId: string, language: string): Promise<LessonLocalization> {
	return apiJson<LessonLocalization>(`/lessons/${seg(lessonId)}/localizations/${seg(language)}`);
}

/**
 * Splits the lesson's script into segments. A lesson already split (stale or not) needs `resplit: true`:
 * re-splitting deletes its translations and audio. `type` omitted = the split it already has (segments if new).
 */
export function splitLesson(lessonId: string, options: { type?: SplitType; resplit?: boolean } = {}): Promise<ParseLessonResult> {
	return apiJson<ParseLessonResult>(`/lessons/${seg(lessonId)}/parse`, {
		method: 'POST',
		json: { ...(options.type ? { type: options.type } : {}), ...(options.resplit ? { resplit: true } : {}) }
	});
}

/** Re-translates every segment (or only `segmentIds`). Text only — audio untouched. */
export function translateLesson(
	lessonId: string,
	language: string,
	options: { segmentIds?: string[] } = {}
): Promise<TranslateLessonResult> {
	return apiJson<TranslateLessonResult>(`/lessons/${seg(lessonId)}/translations/${seg(language)}`, {
		method: 'POST',
		json: options
	});
}

/**
 * Fills in missing audio (translating untranslated segments first). `force`
 * regenerates every clip in scope; `segmentId` restricts to one segment.
 */
export function generateLessonLocalization(
	lessonId: string,
	language: string,
	options: { segmentId?: string; force?: boolean } = {}
): Promise<GenerateLocalizationResult> {
	return apiJson<GenerateLocalizationResult>(
		`/lessons/${seg(lessonId)}/localizations/${seg(language)}/generate`,
		{ method: 'POST', json: options }
	);
}
