// src/services/parsing/splitLesson.ts
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { courseLessons, lessons, type SegmentGranularity } from "../../db/schema.js";
import type { ILessonReadinessService, LessonReadiness } from "../../interfaces/ILessonReadinessService.js";
import type { IScriptProofreader } from "../../interfaces/IScriptProofreader.js";
import { findActiveCourseJob, JobConflictError } from "../jobs/courseJobQueue.js";
import { applyScriptCorrections } from "../proofreading/applyScriptCorrections.js";
import { parseLessonSegments, type ParseLessonDeps, type ParseLessonResult } from "./parseLessonSegments.js";

/** Job types that read or write a course's segments; a split must not run beside them. */
export const SEGMENT_JOB_TYPES = ["translate", "generate"];

/** A proposed fix that wasn't applied automatically — a person decides. */
export interface ScriptReviewItem {
  lessonId: string;
  original: string;
  corrected: string;
  reason: string;
  why: string;
}

export interface ProofreadOutcome {
  fixesApplied: number;
  review: ScriptReviewItem[];
}

/** Lessons among `lessonIds` with script text that was never proofread (script_source_text null). */
export async function proofreadableLessons(db: Database, lessonIds: string[]): Promise<Set<string>> {
  if (!lessonIds.length) return new Set();
  const rows = await db
    .select({ id: lessons.id })
    .from(lessons)
    .where(and(inArray(lessons.id, lessonIds), isNotNull(lessons.scriptText), isNull(lessons.scriptSourceText)));
  return new Set(rows.map((r) => r.id));
}

/**
 * Claude typo check of one script, then saves it: mechanical fixes are
 * applied (script_updated_at bumped when the text changed), the rest is
 * returned for review. script_source_text records the text it was proofread
 * from, so the lesson is never proofread again (idempotent). Only call it for
 * a lesson about to be split — a changed script makes existing segments stale.
 */
export async function proofreadScript(db: Database, proofreader: IScriptProofreader, lessonId: string): Promise<ProofreadOutcome> {
  const [lesson] = await db.select().from(lessons).where(eq(lessons.id, lessonId)).limit(1);
  if (!lesson?.scriptText || lesson.scriptSourceText !== null) return { fixesApplied: 0, review: [] };
  const original = lesson.scriptText;
  const outcome = applyScriptCorrections(original, await proofreader.proofread({ lessonId, text: original }));
  const changed = outcome.text !== original;
  const now = new Date();
  await db
    .update(lessons)
    .set({ scriptText: outcome.text, scriptSourceText: original, ...(changed ? { scriptUpdatedAt: now } : {}), updatedAt: now })
    .where(eq(lessons.id, lessonId));
  return {
    fixesApplied: changed ? outcome.applied.length : 0,
    review: outcome.review.map((r) => ({ lessonId, original: r.original, corrected: r.corrected, reason: r.reason, why: r.why })),
  };
}

export class SplitLessonError extends Error {
  constructor(
    public readonly statusCode: 400 | 404 | 409,
    message: string,
    /** The lesson's readiness, when the refusal is about it (409: re-split not confirmed). */
    public readonly readiness: LessonReadiness | null = null
  ) {
    super(message);
  }
}

export type SplitLessonDeps = ParseLessonDeps & { lessonReadiness: ILessonReadinessService };

/**
 * The lesson-level split, with the same rules as the course split job: a
 * lesson not split yet is split; one already split (stale or not) is re-split
 * only with `resplit: true`, since that deletes its translations and audio;
 * no script → 400. Refused (JobConflictError) while a translate, generate or
 * split job runs for any course the lesson is in.
 */
export async function splitLesson(
  deps: SplitLessonDeps,
  lessonId: string,
  options: { granularity?: SegmentGranularity; resplit?: boolean } = {}
): Promise<ParseLessonResult> {
  const { db } = deps;
  const [readiness] = await deps.lessonReadiness.forLessons([lessonId]);
  if (!readiness) throw new SplitLessonError(404, `No lesson with id "${lessonId}"`);
  if (readiness.status === "no-script") throw new SplitLessonError(400, `Lesson "${lessonId}" has no script to split`, readiness);
  if ((readiness.status === "split" || readiness.status === "stale") && !options.resplit) {
    const why = readiness.status === "stale" ? "its script changed since it was split" : "it is already split";
    throw new SplitLessonError(
      409,
      `Lesson "${lessonId}" not split: ${why}. Re-splitting deletes its translations and audio — send resplit: true to confirm.`,
      readiness
    );
  }

  const courseIds = (await db.select({ courseId: courseLessons.courseId }).from(courseLessons).where(eq(courseLessons.lessonId, lessonId))).map(
    (r) => r.courseId
  );
  for (const courseId of courseIds) {
    const active = await findActiveCourseJob(db, courseId, [...SEGMENT_JOB_TYPES, "parse"]);
    if (active) throw new JobConflictError(active);
  }

  return parseLessonSegments(deps, lessonId, { granularity: options.granularity });
}
