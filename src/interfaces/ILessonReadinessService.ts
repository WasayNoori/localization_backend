import type { SegmentGranularity } from "../db/schema.js";

/**
 * Where a lesson stands before translation:
 *  - no-script: no script_text and no Box file. Nothing to split.
 *  - not-split: has a script and was never split into segments.
 *  - split: split from the current script, ready to translate.
 *  - stale: split, but the script changed afterwards. Only an explicit
 *    re-split fixes it, and that deletes the lesson's translations and audio.
 */
export type LessonReadinessStatus = "no-script" | "not-split" | "split" | "stale";

/** What re-splitting the lesson would delete (segments cascade to these). */
export interface ResplitLoss {
  segments: number;
  /** Segment translations per language, e.g. { fr: 42, es: 40 }. Languages with none are absent. */
  translations: Record<string, number>;
  /** Clips not superseded, all languages ("en" included). */
  activeClips: number;
}

export interface LessonReadiness {
  lessonId: string;
  status: LessonReadinessStatus;
  /** How the current segments were cut; null when not split. */
  granularity: SegmentGranularity | null;
  /** Only for split and stale lessons. */
  loss: ResplitLoss | null;
}

export interface CourseReadinessCounts {
  total: number;
  split: number;
  notSplit: number;
  stale: number;
  noScript: number;
}

/**
 * The single place that decides whether lessons are split. The split job,
 * translation (course and lesson) and the read endpoints all ask this.
 */
export interface ILessonReadinessService {
  /** Readiness of the given lessons, in the order given. Unknown ids are left out. */
  forLessons(lessonIds: string[]): Promise<LessonReadiness[]>;
  /** Every lesson of the course, in course order. Empty for an unknown course. */
  forCourse(courseId: string): Promise<LessonReadiness[]>;
  /** Counts per course for every course with lessons (dashboard). Courses without lessons are absent. */
  countsByCourse(): Promise<Map<string, CourseReadinessCounts>>;
}
