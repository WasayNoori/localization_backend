import type { CourseSplitOptions, CourseSplitPlan } from '../types/catalog';
// One API client module per backend resource — thin wrapper, typed
// request/response, no logic beyond the HTTP call itself.
import { apiJson, seg } from './api-client';
import type { CourseAudioAudit, JobStarted, ProcessingJob } from '../types/jobs';

export function getJob(jobId: string): Promise<ProcessingJob> {
	return apiJson<ProcessingJob>(`/jobs/${seg(jobId)}`);
}

/** The course's recent jobs, newest first. */
export function listCourseJobs(courseId: string): Promise<ProcessingJob[]> {
	return apiJson<ProcessingJob[]>(`/courses/${seg(courseId)}/jobs`);
}

/**
 * Course translation into one language (async; poll getJob): names/descriptions, then scripts.
 * `missing` continues where a previous run stopped. 400 (body `lessons`) when a lesson isn't split.
 */
export function startCourseTranslation(courseId: string, language: string, options: { mode?: 'missing' | 'all' } = {}): Promise<JobStarted> {
	return apiJson<JobStarted>(`/courses/${seg(courseId)}/translations/${seg(language)}`, {
		method: 'POST',
		json: { mode: options.mode ?? 'missing' }
	});
}

/** What a course split would do, and what re-splits delete. Changes nothing. */
export function previewCourseSplit(courseId: string, options: CourseSplitOptions): Promise<CourseSplitPlan> {
	return apiJson<CourseSplitPlan>(`/courses/${seg(courseId)}/parse?dryRun=true`, { method: 'POST', json: options });
}

/**
 * Course split job (async; poll getJob): splits lessons not split yet (proofread first if asked);
 * stale lessons only with resplitStale. 409 = a split, translate or generate job is active; body `{ jobId, job }`.
 */
export function startCourseSplit(courseId: string, options: CourseSplitOptions): Promise<JobStarted> {
	return apiJson<JobStarted>(`/courses/${seg(courseId)}/parse`, { method: 'POST', json: options });
}

/** Text file a course audio job writes instead of clips: Segments.txt, or "<Language> Script.txt". */
export type TextOnly = 'segments' | 'script';

/**
 * Course audio for one language into the course's Box folder (async; poll getJob). Fills only what's missing.
 * `textOnly` writes each lesson's text file to Box and stops (no voice, no clips, no audit). 409 = already
 * an active job for this course + language; its body carries `{ jobId, job }`.
 */
export function startCourseAudio(courseId: string, language: string, options: { textOnly?: TextOnly } = {}): Promise<JobStarted> {
	return apiJson<JobStarted>(`/courses/${seg(courseId)}/localizations/${seg(language)}/generate`, {
		method: 'POST',
		json: options.textOnly === 'segments' ? { segmentsOnly: true } : options.textOnly === 'script' ? { scriptOnly: true } : {}
	});
}

/** Checks one language's audio is complete in Box (sync; reads Box, changes nothing). Also part of every course audio job. */
export function auditCourseAudio(courseId: string, language: string): Promise<CourseAudioAudit> {
	return apiJson<CourseAudioAudit>(`/courses/${seg(courseId)}/localizations/${seg(language)}/audit`);
}
