// Mirrors the backend processing_jobs (GET /jobs/:jobId, GET /courses/:courseId/jobs).

export type JobStatus = 'pending' | 'running' | 'completed' | 'failed';
/** translate = course translation, generate = course audio, parse = course split. */
export type JobType = 'translate' | 'generate' | 'parse';

export interface JobProgress {
	total: number;
	succeeded: string[];
	failed: { lessonId: string; error: string }[];
	skipped?: { lessonId: string; reason: string }[];
	options?: Record<string, string>;
	/** Whole-job failure (crash, restart). Per-lesson failures are in `failed`. */
	error?: string;
	/** Audio: { segmentFiles, clips, characters }; split: { proofread, fixesApplied, split, resplit }; translation: { termsChecked, termsUnclear }. */
	stats?: Record<string, number>;
	/** What the job is doing now ("queued", "checking scripts", "translating scripts", "done"…). */
	phase?: string;
	/** Typo-check proposals not applied automatically — a person decides. */
	review?: { lessonId: string; original: string; corrected: string; reason: string; why: string }[];
	/** Per-lesson remarks that aren't failures. lessonId "" = course-wide. */
	notes?: { lessonId: string; note: string }[];
	/** Course audio: the completeness audit run at the end of the job. */
	audit?: AudioAudit;
}

/** Completeness of a course's audio in one language (GET /courses/:courseId/localizations/:lang/audit). */
export interface AudioAudit {
	ok: boolean;
	checkedAt: string;
	lessons: number;
	lessonsOk: number;
	totals: { segments: number; clipsInDb: number; clipsInBox: number };
	/** Wrong — a lesson isn't complete in Box. */
	problems: { lessonId?: string; problem: string }[];
	/** Worth a look, not wrong in themselves (numbering gaps, extra files). */
	warnings: { lessonId?: string; warning: string }[];
}

export interface CourseAudioAudit extends AudioAudit {
	courseId: string;
	language: string;
}

export interface ProcessingJob {
	id: string;
	scope: string;
	targetId: string;
	type: JobType;
	targetLanguage: string | null;
	status: JobStatus;
	progress: JobProgress;
	createdAt: string;
	updatedAt: string;
}

export interface JobStarted {
	jobId: string;
	job: ProcessingJob;
}
