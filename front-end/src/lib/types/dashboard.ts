// Mirrors GET /api/dashboard (backend IDashboardService) and GET /api/tts/usage.
import type { CourseReadiness, CourseStatus } from './catalog';
import type { JobProgress, JobStatus } from './jobs';

export interface DashboardJob {
	id: string;
	courseId: string;
	courseName: string | null;
	/** parse | translate | generate | quiz … */
	type: string;
	targetLanguage: string | null;
	status: JobStatus;
	progress: JobProgress;
	createdAt: string;
	updatedAt: string;
}

export type AttentionKind = 'failed-job' | 'audit-failed' | 'flagged-names' | 'stale-lessons';

export interface AttentionItem {
	kind: AttentionKind;
	courseId: string;
	courseName: string;
	language: string | null;
	count: number;
	detail: string;
	jobId: string | null;
}

export interface DashboardLanguage {
	language: string;
	translated: number;
	audioReady: number;
	lessonsComplete: number;
	/** Names/descriptions: current translations and Claude flags. English: null. */
	scaffolding: { translated: number; flagged: number } | null;
	/** The newest audio job's audit; null = none yet. ok = complete; missing = lessons/items not done yet (not errors); outdated = a later job finished since. */
	audit: { ok: boolean; problems: number; missing: number; checkedAt: string; outdated: boolean } | null;
	/** Newest job status per type, e.g. { translate: 'completed', quiz: 'failed' }. */
	latestJobs: Record<string, JobStatus>;
}

export interface DashboardCourse {
	id: string;
	courseName: string;
	status: CourseStatus;
	boxFolderId: string | null;
	mondayBoardId: string | null;
	sectionCount: number;
	lessonCount: number;
	segmentCount: number;
	scaffoldingTotal: number;
	readiness: CourseReadiness;
	/** English and languages with any work; absent = not started. */
	languages: DashboardLanguage[];
}

export interface Dashboard {
	generatedAt: string;
	inProgress: DashboardJob[];
	recentlyCompleted: DashboardJob[];
	attention: AttentionItem[];
	courses: DashboardCourse[];
	usage: { deeplBilledCharactersThisMonth: number };
}

/** ElevenLabs character quota for the current billing period. */
export interface TtsUsage {
	used: number;
	limit: number;
	remaining: number;
	resetsAt: string | null;
	tier: string | null;
	fetchedAt: string;
}
