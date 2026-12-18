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
	/** Complete: nothing missing, nothing wrong. */
	ok: boolean;
	checkedAt: string;
	lessons: number;
	lessonsOk: number;
	totals: { segments: number; clipsInDb: number; clipsInBox: number };
	/** Something is there but wrong (Box file isn't the database's, failed QC…). */
	problems: { lessonId?: string; problem: string }[];
	/** Not done yet, grouped by kind ("Missing script", "Missing audio"…). Not an error. Absent on older audits. */
	missing?: AuditMissing[];
	/** Worth a look, not wrong in themselves (numbering gaps, extra files). */
	warnings: { lessonId?: string; warning: string }[];
}

/** One kind of missing work and the lessons it applies to (none = course-level, e.g. the quiz). */
export interface AuditMissing {
	/** Short label, e.g. "Missing script", "Missing quiz". */
	what: string;
	/** Where/how, for course-level items (e.g. the quiz workbook's Box path). */
	detail?: string;
	lessonIds: string[];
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
