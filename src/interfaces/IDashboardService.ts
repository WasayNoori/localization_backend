// src/interfaces/IDashboardService.ts
// The console's home page in one read: jobs across every course, what needs a
// person, and each course's per-language state. Read-only.
import type { ProcessingJobProgress } from "../db/schema.js";
import type { CourseReadinessCounts } from "./ILessonReadinessService.js";

export interface DashboardJob {
  id: string;
  courseId: string;
  /** Null when the course row is gone. */
  courseName: string | null;
  /** parse | translate | generate | quiz (module) … */
  type: string;
  targetLanguage: string | null;
  status: string;
  progress: ProcessingJobProgress;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * failed-job: the newest job of its kind (course + type + language) failed.
 * audit-failed: the newest audio job's audit found problems (missing work alone isn't one; an out-of-date audit isn't one).
 * flagged-names: Claude flagged translated names/descriptions.
 * stale-lessons: scripts changed after the split (re-split needed).
 */
export type AttentionKind = "failed-job" | "audit-failed" | "flagged-names" | "stale-lessons";

export interface AttentionItem {
  kind: AttentionKind;
  courseId: string;
  courseName: string;
  language: string | null;
  /** Lessons, items or problems, depending on the kind. */
  count: number;
  /** One line for a person, e.g. the job's error. */
  detail: string;
  jobId: string | null;
}

export interface DashboardLanguage {
  language: string;
  /** Segments translated (English: every segment). */
  translated: number;
  /** Segments with a passing clip. */
  audioReady: number;
  lessonsComplete: number;
  /** Course name, section titles, lesson names: current translations and Claude flags. English: null. */
  scaffolding: { translated: number; flagged: number } | null;
  /**
   * The newest audio job's audit; null = no audio job has run an audit.
   * ok = complete; problems = things wrong; missing = lessons (or course-level items) not done yet.
   * outdated = another job in this language finished after the audit, so its findings may no longer hold (never an attention item).
   */
  audit: { ok: boolean; problems: number; missing: number; checkedAt: string; outdated: boolean } | null;
  /** Status of the newest job per type in this language, e.g. { translate: "completed", quiz: "failed" }. */
  latestJobs: Record<string, string>;
}

export interface DashboardCourse {
  id: string;
  courseName: string;
  status: string | null;
  boxFolderId: string | null;
  mondayBoardId: string | null;
  sectionCount: number;
  lessonCount: number;
  segmentCount: number;
  /** Course name + section titles + lessons: the scaffolding items per language. */
  scaffoldingTotal: number;
  readiness: CourseReadinessCounts;
  /** English and every language with any work; others are absent (treat as not started). */
  languages: DashboardLanguage[];
}

export interface Dashboard {
  generatedAt: Date;
  /** Pending and running jobs, oldest first. */
  inProgress: DashboardJob[];
  /** Last 10 completed jobs, newest first. */
  recentlyCompleted: DashboardJob[];
  attention: AttentionItem[];
  courses: DashboardCourse[];
  /** From our own rows; ElevenLabs usage comes from GET /tts/usage. */
  usage: { deeplBilledCharactersThisMonth: number };
}

export interface IDashboardService {
  get(): Promise<Dashboard>;
}
