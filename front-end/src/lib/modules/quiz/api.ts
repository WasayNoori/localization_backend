// Quiz module API client — thin wrappers, no logic beyond the HTTP call.
import { apiJson, seg } from '$lib/api/api-client';
import type { JobStarted } from '$lib/types/jobs';
import type { QuizSourceSummary } from './types';

/** Reads the course's quiz source (its Monday board) — counts only, nothing is translated. */
export function getQuizSource(courseId: string): Promise<QuizSourceSummary> {
	return apiJson<QuizSourceSummary>(`/courses/${seg(courseId)}/quiz`);
}

/** Translates the course's quiz into one language (async job, type "quiz"); writes the .xlsx to Box. */
export function startQuizTranslation(courseId: string, language: string, options: { review: boolean }): Promise<JobStarted> {
	return apiJson<JobStarted>(`/courses/${seg(courseId)}/quiz/translations/${seg(language)}`, { method: 'POST', json: options });
}
