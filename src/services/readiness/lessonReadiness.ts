// src/services/readiness/lessonReadiness.ts
import type {
  CourseReadinessCounts,
  ILessonReadinessService,
  LessonReadiness,
  LessonReadinessStatus,
} from "../../interfaces/ILessonReadinessService.js";

export interface LessonSplitFacts {
  /** script_text or a Box file to read it from. */
  hasScript: boolean;
  parsedAt: Date | null;
  scriptUpdatedAt: Date | null;
  segmentCount: number;
}

/**
 * The readiness rule. A lesson counts as split when it was parsed or has
 * segments (rows imported without parsed_at count too); it's stale when the
 * script changed after the parse.
 */
export function classifyLesson(facts: LessonSplitFacts): LessonReadinessStatus {
  const split = facts.parsedAt !== null || facts.segmentCount > 0;
  if (split) {
    const stale = !!facts.parsedAt && !!facts.scriptUpdatedAt && facts.scriptUpdatedAt > facts.parsedAt;
    return stale ? "stale" : "split";
  }
  return facts.hasScript ? "not-split" : "no-script";
}

export function countReadiness(lessons: LessonReadiness[]): CourseReadinessCounts {
  const counts: CourseReadinessCounts = { total: lessons.length, split: 0, notSplit: 0, stale: 0, noScript: 0 };
  for (const l of lessons) {
    if (l.status === "split") counts.split++;
    else if (l.status === "not-split") counts.notSplit++;
    else if (l.status === "stale") counts.stale++;
    else counts.noScript++;
  }
  return counts;
}

const REASONS: Record<Exclude<LessonReadinessStatus, "split">, string> = {
  "not-split": "not split",
  stale: "script changed since split",
  "no-script": "no script",
};

export interface NotSplitLesson {
  lessonId: string;
  status: Exclude<LessonReadinessStatus, "split">;
  reason: string;
}

/** The lessons that block translation, with why. Empty = all split. */
export function notSplitLessons(lessons: LessonReadiness[]): NotSplitLesson[] {
  return lessons.flatMap((l) => (l.status === "split" ? [] : [{ lessonId: l.lessonId, status: l.status, reason: REASONS[l.status] }]));
}

/** Translation was asked for lessons that aren't split. Routes answer 400 with `lessons`. */
export class LessonsNotSplitError extends Error {
  constructor(public readonly lessons: NotSplitLesson[]) {
    const shown = lessons.slice(0, 5).map((l) => `${l.lessonId}: ${l.reason}`);
    const more = lessons.length > shown.length ? ` (and ${lessons.length - shown.length} more)` : "";
    super(`Split these lessons before translating: ${shown.join("; ")}${more}`);
  }
}

/** Throws LessonsNotSplitError unless every given lesson is split. */
export function assertAllSplit(lessons: LessonReadiness[]): void {
  const blocking = notSplitLessons(lessons);
  if (blocking.length) throw new LessonsNotSplitError(blocking);
}

/** Translation's gate for a whole course. */
export async function assertCourseSplit(readiness: ILessonReadinessService, courseId: string): Promise<void> {
  assertAllSplit(await readiness.forCourse(courseId));
}

/** Translation's gate for one lesson. */
export async function assertLessonSplit(readiness: ILessonReadinessService, lessonId: string): Promise<void> {
  assertAllSplit(await readiness.forLessons([lessonId]));
}
