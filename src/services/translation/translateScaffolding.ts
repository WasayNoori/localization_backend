// src/services/translation/translateScaffolding.ts
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import {
  courses,
  courseLessons,
  courseSections,
  courseTranslations,
  lessons,
  lessonTranslations,
  sectionTranslations,
  type ReviewSuggestion,
} from "../../db/schema.js";
import type { ITranslationReviewer, ReviewItem, ReviewVerdict } from "../../interfaces/ITranslationReviewer.js";
import { translateTexts, type TranslateTextsDeps } from "./translateTexts.js";

// "Scaffolding" = a course's name and description, section titles, lesson
// names and lesson descriptions — everything learners see around the lesson audio.

export interface TranslateScaffoldingDeps extends TranslateTextsDeps {
  translationReviewer: ITranslationReviewer;
}

/**
 * missing: only items never translated or whose English changed.
 * all: everything except hand corrections whose English is unchanged.
 * flagged: no DeepL — Claude re-checks what's currently flagged (adds suggested fixes; may clear a flag).
 */
export type ScaffoldingMode = "missing" | "all" | "flagged";

export class TranslateScaffoldingError extends Error {
  constructor(
    public readonly statusCode: 400 | 404,
    message: string
  ) {
    super(message);
  }
}

export interface ScaffoldingReviewSummary {
  /** Claude reviewed this run's translations. False when there was nothing to review or the reviewer failed. */
  ran: boolean;
  flagged: number;
  /** Flagged items retried with DeepL using Claude's instruction, and how many of those passed Claude's re-check. */
  retried: number;
  retryFixed: number;
  /** Reviewer failure — translations are still saved, just unreviewed. */
  error: string | null;
}

export interface TranslateCourseScaffoldingResult {
  courseId: string;
  targetLanguage: string;
  mode: ScaffoldingMode;
  translated: { course: number; sections: number; lessons: number };
  skipped: { course: number; sections: number; lessons: number };
  /** Hand corrections left as they are (counted in `skipped` too). */
  keptCorrections: number;
  review: ScaffoldingReviewSummary;
  /** mode "flagged" only: flagged items Claude re-checked (each name/description counts once). */
  rechecked?: number;
}

type LessonRow = typeof lessons.$inferSelect;
type CourseRow = typeof courses.$inferSelect;
type ReviewFields = {
  reviewStatus: string | null;
  reviewNote: string | null;
  reviewSuggestion: ReviewSuggestion | null;
  reviewedAt: Date | null;
};
/** A verdict plus where its suggestion came from (set by the DeepL retry). */
type Verdict = ReviewVerdict & { suggestionSource?: "deepl" | "claude" };

/**
 * The scaffolding command for one course + language: DeepL translates (one
 * path, glossary + context — translateTexts), then Claude sanity-checks the
 * results and flags only clearly wrong items, each with a suggested fix.
 * DeepL's text is always what's stored; a flag and its suggestion are advice
 * for a human. Reviewer failure never loses the
 * translations. Sync on purpose — a few batched requests, not a fan-out.
 */
export async function translateCourseScaffolding(
  deps: TranslateScaffoldingDeps,
  courseId: string,
  targetLanguage: string,
  mode: ScaffoldingMode = "missing"
): Promise<TranslateCourseScaffoldingResult> {
  const { db } = deps;
  if (targetLanguage === "en") throw new TranslateScaffoldingError(400, `"en" is the source language — nothing to translate`);

  const [course] = await db.select().from(courses).where(eq(courses.id, courseId)).limit(1);
  if (!course) throw new TranslateScaffoldingError(404, `No course with id "${courseId}"`);

  const sections = await db
    .select()
    .from(courseSections)
    .where(eq(courseSections.courseId, courseId))
    .orderBy(asc(courseSections.sectionIndex));
  const lessonList = (
    await db
      .select({ lesson: lessons })
      .from(courseLessons)
      .innerJoin(lessons, eq(courseLessons.lessonId, lessons.id))
      .where(eq(courseLessons.courseId, courseId))
      .orderBy(asc(courseLessons.position))
  ).map((r) => r.lesson);

  const [existingCourse, existingSections, existingLessons] = await Promise.all([
    db.select().from(courseTranslations).where(eq(courseTranslations.courseId, courseId)),
    sections.length
      ? db.select().from(sectionTranslations).where(inArray(sectionTranslations.sectionId, sections.map((s) => s.id)))
      : Promise.resolve([]),
    lessonList.length
      ? db.select().from(lessonTranslations).where(inArray(lessonTranslations.lessonId, lessonList.map((l) => l.id)))
      : Promise.resolve([]),
  ]);
  const inLang = <T extends { targetLanguage: string }>(rows: T[]) => rows.filter((r) => r.targetLanguage === targetLanguage);

  // "current" = translated from today's English. A current hand correction is
  // kept even in mode "all"; a stale one is replaced like any stale row.
  const all = mode === "all";
  const courseRow = inLang(existingCourse).find((r) => !courseTitlesStale(r, course));
  const currentSections = new Map(
    inLang(existingSections)
      .filter((r) => sections.find((s) => s.id === r.sectionId)?.title === r.sourceTitle)
      .map((r) => [r.sectionId, r])
  );
  const currentLessons = new Map(
    inLang(existingLessons)
      .filter((r) => !lessonTitlesStale(r, lessonList.find((l) => l.id === r.lessonId)!))
      .map((r) => [r.lessonId, r])
  );
  if (mode === "flagged") {
    return recheckFlagged(deps, { course, sections, lessonList, courseRow, currentSections, currentLessons }, targetLanguage);
  }
  const redo = (row: { editedAt: Date | null } | undefined) => !row || (all && !row.editedAt);
  const doCourse = redo(courseRow);
  const doSections = sections.filter((s) => redo(currentSections.get(s.id)));
  const doLessons = lessonList.filter((l) => redo(currentLessons.get(l.id)));
  const keptCorrections =
    (courseRow?.editedAt ? 1 : 0) +
    [...currentSections.values()].filter((r) => r.editedAt).length +
    [...currentLessons.values()].filter((r) => r.editedAt).length;

  const items: Omit<ReviewItem, "translation">[] = [];
  if (doCourse) items.push(...courseItems(course));
  for (const s of doSections) items.push({ key: `section:${s.id}`, kind: "section", source: s.title });
  for (const l of doLessons) items.push(...lessonItems(l));

  const outline = courseOutline(course, sections, lessonList);
  const { translations, glossaryId, verdicts, review } = await translateAndReview(deps, items, targetLanguage, outline, outline);
  const now = new Date();

  await db.transaction(async (tx) => {
    if (doCourse) {
      const keys = courseItems(course).map((i) => i.key);
      const values = {
        courseName: translations.get(`course:${course.id}`)!,
        description: course.description ? translations.get(`courseDescription:${course.id}`)! : null,
        sourceCourseName: course.courseName,
        sourceDescription: course.description,
        deeplGlossaryId: glossaryId ?? null,
        ...reviewFields(keys, verdicts, now),
        editedAt: null,
        updatedAt: now,
      };
      await tx
        .insert(courseTranslations)
        .values({ courseId, targetLanguage, ...values })
        .onConflictDoUpdate({ target: [courseTranslations.courseId, courseTranslations.targetLanguage], set: values });
    }
    for (const s of doSections) {
      const key = `section:${s.id}`;
      const values = {
        title: translations.get(key)!,
        sourceTitle: s.title,
        deeplGlossaryId: glossaryId ?? null,
        ...reviewFields([key], verdicts, now),
        editedAt: null,
        updatedAt: now,
      };
      await tx
        .insert(sectionTranslations)
        .values({ sectionId: s.id, targetLanguage, ...values })
        .onConflictDoUpdate({ target: [sectionTranslations.sectionId, sectionTranslations.targetLanguage], set: values });
    }
    for (const l of doLessons) {
      await upsertLessonTranslation(tx, l, targetLanguage, translations, verdicts, glossaryId, now);
    }
  });

  return {
    courseId,
    targetLanguage,
    mode,
    translated: { course: doCourse ? 1 : 0, sections: doSections.length, lessons: doLessons.length },
    skipped: {
      course: doCourse ? 0 : 1,
      sections: sections.length - doSections.length,
      lessons: lessonList.length - doLessons.length,
    },
    keptCorrections,
    review,
  };
}

/**
 * One lesson's name + description, through the same translate-and-review
 * pipeline. Used by lesson translation, which only fills a lesson's
 * scaffolding when it's missing or stale — it never re-translates current
 * (possibly reviewed) titles; that's the course scaffolding command's job.
 * Returns whether anything was translated.
 */
export async function translateLessonScaffoldingIfNeeded(
  deps: TranslateScaffoldingDeps,
  lesson: LessonRow,
  targetLanguage: string,
  /** DeepL context — the lesson script (capped), when the caller has it. */
  scriptContext?: string
): Promise<{ translated: boolean; review: ScaffoldingReviewSummary }> {
  const [existing] = await deps.db
    .select()
    .from(lessonTranslations)
    .where(and(eq(lessonTranslations.lessonId, lesson.id), eq(lessonTranslations.targetLanguage, targetLanguage)))
    .limit(1);
  if (existing && !lessonTitlesStale(existing, lesson)) {
    return { translated: false, review: { ran: false, flagged: 0, retried: 0, retryFixed: 0, error: null } };
  }

  const outline = [`Lesson: ${lesson.lessonName}`, ...(lesson.description ? [`Description: ${lesson.description}`] : [])].join("\n");
  const { translations, glossaryId, verdicts, review } = await translateAndReview(
    deps,
    lessonItems(lesson),
    targetLanguage,
    outline,
    scriptContext
  );
  await upsertLessonTranslation(deps.db, lesson, targetLanguage, translations, verdicts, glossaryId, new Date());
  return { translated: true, review };
}

export function courseTitlesStale(
  t: { sourceCourseName: string; sourceDescription: string | null },
  course: { courseName: string; description: string | null }
): boolean {
  return t.sourceCourseName !== course.courseName || (t.sourceDescription ?? null) !== (course.description ?? null);
}

export function lessonTitlesStale(
  t: { sourceLessonName: string; sourceDescription: string | null },
  lesson: { lessonName: string; description: string | null }
): boolean {
  return t.sourceLessonName !== lesson.lessonName || (t.sourceDescription ?? null) !== (lesson.description ?? null);
}

// --- pipeline ---------------------------------------------------------------

/** `outline` is what Claude sees; `deeplContext` what DeepL gets (defaults to the outline). */
async function translateAndReview(
  deps: TranslateScaffoldingDeps,
  items: Omit<ReviewItem, "translation">[],
  targetLanguage: string,
  outline: string,
  deeplContext: string = outline
): Promise<{
  translations: Map<string, string>;
  glossaryId: string | undefined;
  verdicts: Map<string, Verdict>;
  review: ScaffoldingReviewSummary;
}> {
  const { translatedTexts, glossaryId, lengthWarnings } = await translateTexts(deps, {
    texts: items.map((i) => i.source),
    targetLanguage,
    context: deeplContext,
  });
  const translations = new Map(items.map((item, i) => [item.key, translatedTexts[i]]));

  const verdicts = new Map<string, Verdict>();
  const review: ScaffoldingReviewSummary = { ran: false, flagged: 0, retried: 0, retryFixed: 0, error: null };
  if (items.length > 0) {
    const reviewed = items.map((item) => ({ ...item, translation: translations.get(item.key)! }));
    try {
      const result = await deps.translationReviewer.review({ targetLanguage, context: outline, items: reviewed });
      for (const v of result) verdicts.set(v.key, v);
      review.ran = true;
      review.flagged = result.filter((v) => v.flagged).length;
    } catch (err) {
      review.error = err instanceof Error ? err.message : String(err);
    }
    if (review.ran) await retryFlagged(deps, reviewed, verdicts, targetLanguage, outline, deeplContext, review);
  }
  // Length check: still truncated after the retries → flagged, whatever the review said.
  items.forEach((item, i) => {
    const warning = lengthWarnings[i];
    if (!warning) return;
    const before = verdicts.get(item.key);
    if (!before?.flagged) review.flagged++;
    verdicts.set(item.key, {
      key: item.key,
      flagged: true,
      reason: before?.flagged && before.reason ? `${warning}. ${before.reason}` : warning,
      suggestion: before?.flagged ? before.suggestion : null,
      suggestionSource: before?.flagged ? before.suggestionSource : undefined,
      instruction: before?.flagged ? before.instruction : null,
    });
  });
  return { translations, glossaryId, verdicts, review };
}

function lessonItems(l: LessonRow): Omit<ReviewItem, "translation">[] {
  return [
    { key: `lessonName:${l.id}`, kind: "lessonName", source: l.lessonName },
    ...(l.description ? [{ key: `lessonDescription:${l.id}`, kind: "lessonDescription" as const, source: l.description }] : []),
  ];
}

function courseItems(c: CourseRow): Omit<ReviewItem, "translation">[] {
  return [
    { key: `course:${c.id}`, kind: "course", source: c.courseName },
    ...(c.description ? [{ key: `courseDescription:${c.id}`, kind: "courseDescription" as const, source: c.description }] : []),
  ];
}

function courseOutline(c: CourseRow, sections: { sectionIndex: number; title: string }[], lessonList: LessonRow[]): string {
  return [
    `Course: ${c.courseName}`,
    ...(c.description ? [`Course description: ${c.description}`] : []),
    ...sections.map((s) => `Section ${s.sectionIndex}: ${s.title}`),
    ...lessonList.map((l) => `Lesson: ${l.lessonName}`),
  ].join("\n");
}

/**
 * Each flagged item that came with an instruction is sent to DeepL once more
 * on its own — same glossary and context, plus the reviewer's instruction as
 * custom_instructions (e.g. "data" → "données", where the glossary's
 * Datum → Référence entry leaks into "data"). Claude re-checks the retries in
 * one call; a retry it passes becomes the suggestion (source "deepl"),
 * otherwise Claude's own suggestion stays. The stored text never changes
 * here. A failure (DeepL or Claude) just leaves Claude's suggestions.
 */
async function retryFlagged(
  deps: TranslateScaffoldingDeps,
  items: ReviewItem[],
  verdicts: Map<string, Verdict>,
  targetLanguage: string,
  outline: string,
  deeplContext: string | undefined,
  review: ScaffoldingReviewSummary
): Promise<void> {
  const toRetry = items.filter((i) => verdicts.get(i.key)?.flagged && verdicts.get(i.key)?.instruction);
  if (!toRetry.length) return;
  try {
    const retried: ReviewItem[] = [];
    for (const item of toRetry) {
      const { translatedTexts } = await translateTexts(deps, {
        texts: [item.source],
        targetLanguage,
        context: deeplContext,
        customInstructions: [verdicts.get(item.key)!.instruction!],
      });
      // Same text back = the instruction didn't help; nothing to re-check.
      if (translatedTexts[0] && translatedTexts[0] !== item.translation) retried.push({ ...item, translation: translatedTexts[0] });
    }
    review.retried = toRetry.length;
    if (!retried.length) return;
    const recheck = await deps.translationReviewer.review({ targetLanguage, context: outline, items: retried });
    for (const r of retried) {
      const v = recheck.find((x) => x.key === r.key);
      if (v && !v.flagged) {
        const original = verdicts.get(r.key)!;
        verdicts.set(r.key, { ...original, suggestion: r.translation, suggestionSource: "deepl" });
        review.retryFixed++;
      }
    }
  } catch {
    // Claude's own suggestions stand.
  }
}

/**
 * Review state for a stored row from its items' verdicts: 'flagged' if any
 * item was flagged (reasons joined), 'ok' if all were reviewed and passed,
 * null if any item went unreviewed.
 */
function reviewFields(keys: string[], verdicts: Map<string, Verdict>, now: Date): ReviewFields {
  const found = keys.map((k) => verdicts.get(k));
  const flagged = found.filter((v): v is Verdict => !!v?.flagged);
  if (flagged.length) {
    const label = (key: string) => (key.includes("Description:") ? "Description" : "Name");
    const note = flagged.map((v) => (keys.length > 1 ? `${label(v.key)}: ${v.reason}` : v.reason)).join(" ");
    const suggestion: ReviewSuggestion = Object.fromEntries(
      flagged.filter((v) => v.suggestion).map((v) => [FIELD_OF[v.key.split(":")[0]], { text: v.suggestion!, source: v.suggestionSource ?? "claude" }])
    );
    return { reviewStatus: "flagged", reviewNote: note, reviewSuggestion: Object.keys(suggestion).length ? suggestion : null, reviewedAt: now };
  }
  if (found.every((v) => v)) return { reviewStatus: "ok", reviewNote: null, reviewSuggestion: null, reviewedAt: now };
  return { reviewStatus: null, reviewNote: null, reviewSuggestion: null, reviewedAt: null };
}

/** Review item key prefix → the stored field its suggestion replaces. */
const FIELD_OF: Record<string, string> = {
  course: "courseName",
  courseDescription: "description",
  section: "title",
  lessonName: "lessonName",
  lessonDescription: "description",
};

/**
 * mode "flagged": Claude re-checks the stored translations that are flagged
 * now (nothing re-translated) — gives older flags a suggested fix (a DeepL
 * retry with Claude's instruction when it passes, else Claude's wording), and
 * clears a flag Claude no longer stands by.
 */
async function recheckFlagged(
  deps: TranslateScaffoldingDeps,
  ctx: {
    course: CourseRow;
    sections: (typeof courseSections.$inferSelect)[];
    lessonList: LessonRow[];
    courseRow: (typeof courseTranslations.$inferSelect) | undefined;
    currentSections: Map<string, typeof sectionTranslations.$inferSelect>;
    currentLessons: Map<string, typeof lessonTranslations.$inferSelect>;
  },
  targetLanguage: string
): Promise<TranslateCourseScaffoldingResult> {
  const { course, sections, lessonList, courseRow } = ctx;
  const isFlagged = (r: { reviewStatus: string | null; editedAt: Date | null } | undefined) => r?.reviewStatus === "flagged" && !r.editedAt;
  const items: ReviewItem[] = [];
  if (courseRow && isFlagged(courseRow)) {
    items.push({ key: `course:${course.id}`, kind: "course", source: course.courseName, translation: courseRow.courseName });
    if (course.description && courseRow.description)
      items.push({ key: `courseDescription:${course.id}`, kind: "courseDescription", source: course.description, translation: courseRow.description });
  }
  const sectionRows = sections.filter((s) => isFlagged(ctx.currentSections.get(s.id)));
  for (const s of sectionRows) items.push({ key: `section:${s.id}`, kind: "section", source: s.title, translation: ctx.currentSections.get(s.id)!.title });
  const lessonRows = lessonList.filter((l) => isFlagged(ctx.currentLessons.get(l.id)));
  for (const l of lessonRows) {
    const row = ctx.currentLessons.get(l.id)!;
    items.push({ key: `lessonName:${l.id}`, kind: "lessonName", source: l.lessonName, translation: row.lessonName });
    if (l.description && row.description)
      items.push({ key: `lessonDescription:${l.id}`, kind: "lessonDescription", source: l.description, translation: row.description });
  }

  const review: ScaffoldingReviewSummary = { ran: false, flagged: 0, retried: 0, retryFixed: 0, error: null };
  const result: TranslateCourseScaffoldingResult = {
    courseId: course.id,
    targetLanguage,
    mode: "flagged",
    translated: { course: 0, sections: 0, lessons: 0 },
    skipped: { course: 1, sections: sections.length, lessons: lessonList.length },
    keptCorrections: 0,
    review,
    rechecked: items.length,
  };
  if (!items.length) return result;

  const verdicts = new Map<string, Verdict>();
  const outline = courseOutline(course, sections, lessonList);
  try {
    for (const v of await deps.translationReviewer.review({ targetLanguage, context: outline, items })) verdicts.set(v.key, v);
    review.ran = true;
    review.flagged = [...verdicts.values()].filter((v) => v.flagged).length;
  } catch (err) {
    review.error = err instanceof Error ? err.message : String(err);
    return result;
  }
  await retryFlagged(deps, items, verdicts, targetLanguage, outline, outline, review);
  const now = new Date();
  // Only rows whose every item got a verdict change; the rest keep their flag as it was.
  const keysOf = (all: ReviewItem[], prefixId: string) => all.filter((i) => i.key.endsWith(`:${prefixId}`)).map((i) => i.key);
  const complete = (keys: string[]) => keys.length > 0 && keys.every((k) => verdicts.has(k));
  await deps.db.transaction(async (tx) => {
    const courseKeys = keysOf(items, course.id).filter((k) => k.startsWith("course"));
    if (complete(courseKeys))
      await tx
        .update(courseTranslations)
        .set({ ...reviewFields(courseKeys, verdicts, now), updatedAt: now })
        .where(and(eq(courseTranslations.courseId, course.id), eq(courseTranslations.targetLanguage, targetLanguage)));
    for (const s of sectionRows) {
      const keys = [`section:${s.id}`];
      if (complete(keys))
        await tx
          .update(sectionTranslations)
          .set({ ...reviewFields(keys, verdicts, now), updatedAt: now })
          .where(and(eq(sectionTranslations.sectionId, s.id), eq(sectionTranslations.targetLanguage, targetLanguage)));
    }
    for (const l of lessonRows) {
      const keys = items.filter((i) => i.key === `lessonName:${l.id}` || i.key === `lessonDescription:${l.id}`).map((i) => i.key);
      if (complete(keys))
        await tx
          .update(lessonTranslations)
          .set({ ...reviewFields(keys, verdicts, now), updatedAt: now })
          .where(and(eq(lessonTranslations.lessonId, l.id), eq(lessonTranslations.targetLanguage, targetLanguage)));
    }
  });
  return result;
}

async function upsertLessonTranslation(
  db: Pick<Database, "insert">,
  lesson: LessonRow,
  targetLanguage: string,
  translations: Map<string, string>,
  verdicts: Map<string, Verdict>,
  glossaryId: string | undefined,
  now: Date
) {
  const keys = lessonItems(lesson).map((i) => i.key);
  const values = {
    lessonName: translations.get(`lessonName:${lesson.id}`)!,
    description: lesson.description ? translations.get(`lessonDescription:${lesson.id}`)! : null,
    sourceLessonName: lesson.lessonName,
    sourceDescription: lesson.description,
    deeplGlossaryId: glossaryId ?? null,
    ...reviewFields(keys, verdicts, now),
    editedAt: null,
    updatedAt: now,
  };
  await db
    .insert(lessonTranslations)
    .values({ lessonId: lesson.id, targetLanguage, ...values })
    .onConflictDoUpdate({ target: [lessonTranslations.lessonId, lessonTranslations.targetLanguage], set: values });
}
