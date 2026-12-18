// src/services/catalog/getCourseStructure.ts
import { asc, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import {
  courses,
  courseSections,
  courseLessons,
  courseTranslations,
  lessons,
  lessonTranslations,
  sectionTranslations,
  type ReviewSuggestion,
} from "../../db/schema.js";
import { courseTitlesStale, lessonTitlesStale } from "../translation/translateScaffolding.js";
import { getLocalizationCoverage, sumCoverage, type LanguageCoverage } from "./getLocalizationCoverage.js";
import type {
  CourseReadinessCounts,
  LessonReadiness,
  LessonReadinessStatus,
  ResplitLoss,
} from "../../interfaces/ILessonReadinessService.js";
import { countReadiness } from "../readiness/lessonReadiness.js";

export interface CourseStructureLesson {
  id: string;
  lessonName: string;
  description: string | null;
  position: number | null;
  hasScript: boolean;
  boxFileId: string | null;
  parsedAt: Date | null;
  segmentCount: number;
  /** "segment" or "sentence" — how the lesson was parsed; null = not parsed. */
  granularity: "segment" | "sentence" | null;
  /** Script changed after the last parse — segments were cut from an older script. */
  parseStale: boolean;
  /** Per-language counts; languages with no work yet are absent (treat as zero). */
  localization: LanguageCoverage[];
  tags: string[];
  /** Translated name/description per language; `stale` = English changed since. */
  translations: { language: string; lessonName: string; description: string | null; stale: boolean; review: ScaffoldingReview }[];
}

/**
 * Claude's sanity check: 'ok' | 'flagged' | null (not reviewed). `note` only when flagged.
 * `edited` = a person corrected the text by hand (status/note are then null).
 */
export interface ScaffoldingReview {
  status: "ok" | "flagged" | null;
  note: string | null;
  /** Suggested fix per flagged field ({ lessonName, description, title, courseName } → { text, source }); null if none. */
  suggestion: ReviewSuggestion | null;
  edited: boolean;
}

/** Rows written before suggestions had a source stored plain strings — those were Claude's. */
function normalizeSuggestion(s: ReviewSuggestion | Record<string, string> | null): ReviewSuggestion | null {
  if (!s) return null;
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, typeof v === "string" ? { text: v, source: "claude" as const } : v]));
}

export const reviewOf = (r: {
  reviewStatus: string | null;
  reviewNote: string | null;
  reviewSuggestion: ReviewSuggestion | Record<string, string> | null;
  editedAt: Date | null;
}): ScaffoldingReview => ({
  status: r.reviewStatus === "ok" || r.reviewStatus === "flagged" ? r.reviewStatus : null,
  note: r.reviewNote,
  suggestion: r.reviewStatus === "flagged" ? normalizeSuggestion(r.reviewSuggestion) : null,
  edited: r.editedAt !== null,
});

export interface CourseStructureSection {
  id: string;
  sectionIndex: number;
  title: string;
  translations: { language: string; title: string; stale: boolean; review: ScaffoldingReview }[];
  lessons: CourseStructureLesson[];
}

export interface CourseStructure {
  id: string;
  courseName: string;
  description: string | null;
  status: "Draft" | "Released";
  boxFolderId: string | null;
  mondayBoardId: string | null;
  updatedAt: Date;
  segmentCount: number;
  coverage: (LanguageCoverage & { lessonsComplete: number })[];
  translations: { language: string; courseName: string; description: string | null; stale: boolean; review: ScaffoldingReview }[];
  sections: CourseStructureSection[];
  /** Members not placed in any section (e.g. rows from before sections existed). */
  unsectionedLessons: CourseStructureLesson[];
}

/** Read-only: course → ordered sections → ordered lessons, with parse state. Null if the course doesn't exist. */
export async function getCourseStructure(db: Database, courseId: string): Promise<CourseStructure | null> {
  const [course] = await db.select().from(courses).where(eq(courses.id, courseId)).limit(1);
  if (!course) return null;

  const sectionRows = await db
    .select()
    .from(courseSections)
    .where(eq(courseSections.courseId, courseId))
    .orderBy(asc(courseSections.sectionIndex));

  const memberRows = await db
    .select({
      sectionId: courseLessons.sectionId,
      position: courseLessons.position,
      lesson: lessons,
    })
    .from(courseLessons)
    .innerJoin(lessons, eq(courseLessons.lessonId, lessons.id))
    .where(eq(courseLessons.courseId, courseId))
    .orderBy(asc(courseLessons.position), asc(lessons.id));

  const lessonIds = memberRows.map((m) => m.lesson.id);
  const coverage = await getLocalizationCoverage(db, lessonIds);
  const sectionIds = sectionRows.map((s) => s.id);
  const [courseTr, sectionTr, lessonTr] = await Promise.all([
    db.select().from(courseTranslations).where(eq(courseTranslations.courseId, courseId)),
    sectionIds.length
      ? db.select().from(sectionTranslations).where(inArray(sectionTranslations.sectionId, sectionIds))
      : Promise.resolve([]),
    lessonIds.length
      ? db.select().from(lessonTranslations).where(inArray(lessonTranslations.lessonId, lessonIds))
      : Promise.resolve([]),
  ]);
  const byLanguage = <T extends { targetLanguage: string }>(a: T, b: T) => a.targetLanguage.localeCompare(b.targetLanguage);

  const toLesson = (m: (typeof memberRows)[number]): CourseStructureLesson => {
    const l = m.lesson;
    return {
      id: l.id,
      lessonName: l.lessonName,
      description: l.description,
      position: m.position,
      hasScript: l.scriptText !== null,
      boxFileId: l.boxFileId,
      parsedAt: l.parsedAt,
      segmentCount: coverage.get(l.id)!.segmentCount,
      granularity: coverage.get(l.id)!.granularity,
      parseStale: !!(l.parsedAt && l.scriptUpdatedAt && l.scriptUpdatedAt > l.parsedAt),
      localization: coverage.get(l.id)!.languages,
      tags: l.tags,
      translations: lessonTr
        .filter((t) => t.lessonId === l.id)
        .sort(byLanguage)
        .map((t) => ({
          language: t.targetLanguage,
          lessonName: t.lessonName,
          description: t.description,
          stale: lessonTitlesStale(t, l),
          review: reviewOf(t),
        })),
    };
  };

  const totals = sumCoverage(lessonIds.map((id) => coverage.get(id)!));

  return {
    id: course.id,
    courseName: course.courseName,
    description: course.description,
    status: course.status,
    boxFolderId: course.boxFolderId,
    mondayBoardId: course.mondayBoardId,
    updatedAt: course.updatedAt,
    segmentCount: totals.segmentCount,
    coverage: totals.languages,
    translations: courseTr
      .sort(byLanguage)
      .map((t) => ({
        language: t.targetLanguage,
        courseName: t.courseName,
        description: t.description,
        stale: courseTitlesStale(t, course),
        review: reviewOf(t),
      })),
    sections: sectionRows.map((s) => ({
      id: s.id,
      sectionIndex: s.sectionIndex,
      title: s.title,
      translations: sectionTr
        .filter((t) => t.sectionId === s.id)
        .sort(byLanguage)
        .map((t) => ({ language: t.targetLanguage, title: t.title, stale: t.sourceTitle !== s.title, review: reviewOf(t) })),
      lessons: memberRows.filter((m) => m.sectionId === s.id).map(toLesson),
    })),
    unsectionedLessons: memberRows.filter((m) => m.sectionId === null).map(toLesson),
  };
}

export type CourseStructureLessonWithReadiness = CourseStructureLesson & {
  /** no-script | not-split | split | stale — see ILessonReadinessService. */
  splitStatus: LessonReadinessStatus;
  /** What re-splitting would delete; null unless split or stale. */
  resplitLoss: ResplitLoss | null;
};

export type CourseStructureWithReadiness = Omit<CourseStructure, "sections" | "unsectionedLessons"> & {
  /** Per-status lesson counts; translation needs every lesson split. */
  readiness: CourseReadinessCounts;
  sections: (Omit<CourseStructureSection, "lessons"> & { lessons: CourseStructureLessonWithReadiness[] })[];
  unsectionedLessons: CourseStructureLessonWithReadiness[];
};

/** Adds each lesson's split status (and the course's counts) from the readiness service's answer for the course. */
export function withReadiness(structure: CourseStructure, readiness: LessonReadiness[]): CourseStructureWithReadiness {
  const byId = new Map(readiness.map((r) => [r.lessonId, r]));
  const add = (l: CourseStructureLesson): CourseStructureLessonWithReadiness => {
    const r = byId.get(l.id);
    return { ...l, splitStatus: r?.status ?? "no-script", resplitLoss: r?.loss ?? null };
  };
  return {
    ...structure,
    readiness: countReadiness(readiness),
    sections: structure.sections.map((s) => ({ ...s, lessons: s.lessons.map(add) })),
    unsectionedLessons: structure.unsectionedLessons.map(add),
  };
}
