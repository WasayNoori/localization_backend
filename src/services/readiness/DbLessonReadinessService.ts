// src/services/readiness/DbLessonReadinessService.ts
import { and, count, eq, inArray, min, ne } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { lessons, lessonSegments, segmentTranslations, ttsClips, type SegmentGranularity } from "../../db/schema.js";
import type { ILessonReadinessService, LessonReadiness, ResplitLoss } from "../../interfaces/ILessonReadinessService.js";
import { courseLessonOrder } from "../translation/translateCourseLessons.js";
import { classifyLesson } from "./lessonReadiness.js";

/** Readiness from lessons + lesson_segments, with re-split loss counted from translations and clips. Four queries per call. */
export class DbLessonReadinessService implements ILessonReadinessService {
  constructor(private readonly db: Database) {}

  async forCourse(courseId: string): Promise<LessonReadiness[]> {
    return this.forLessons(await courseLessonOrder(this.db, courseId));
  }

  async forLessons(lessonIds: string[]): Promise<LessonReadiness[]> {
    if (!lessonIds.length) return [];
    const { db } = this;
    const [rows, segmentRows, translationRows, clipRows] = await Promise.all([
      db
        .select({
          id: lessons.id,
          scriptText: lessons.scriptText,
          boxFileId: lessons.boxFileId,
          parsedAt: lessons.parsedAt,
          scriptUpdatedAt: lessons.scriptUpdatedAt,
        })
        .from(lessons)
        .where(inArray(lessons.id, lessonIds)),
      db
        .select({ lessonId: lessonSegments.lessonId, n: count(), granularity: min(lessonSegments.granularity) })
        .from(lessonSegments)
        .where(inArray(lessonSegments.lessonId, lessonIds))
        .groupBy(lessonSegments.lessonId),
      db
        .select({ lessonId: lessonSegments.lessonId, language: segmentTranslations.targetLanguage, n: count() })
        .from(segmentTranslations)
        .innerJoin(lessonSegments, eq(segmentTranslations.segmentId, lessonSegments.id))
        .where(inArray(lessonSegments.lessonId, lessonIds))
        .groupBy(lessonSegments.lessonId, segmentTranslations.targetLanguage),
      db
        .select({ lessonId: lessonSegments.lessonId, n: count() })
        .from(ttsClips)
        .innerJoin(lessonSegments, eq(ttsClips.segmentId, lessonSegments.id))
        .where(and(inArray(lessonSegments.lessonId, lessonIds), ne(ttsClips.qcStatus, "superseded")))
        .groupBy(lessonSegments.lessonId),
    ]);

    const byId = new Map(rows.map((r) => [r.id, r]));
    const segmentsOf = new Map(segmentRows.map((s) => [s.lessonId, s]));
    const clipsOf = new Map(clipRows.map((c) => [c.lessonId, Number(c.n)]));
    const translationsOf = new Map<string, Record<string, number>>();
    for (const t of translationRows) {
      const perLanguage = translationsOf.get(t.lessonId) ?? {};
      perLanguage[t.language] = Number(t.n);
      translationsOf.set(t.lessonId, perLanguage);
    }

    return lessonIds.flatMap((lessonId) => {
      const row = byId.get(lessonId);
      if (!row) return [];
      const segments = segmentsOf.get(lessonId);
      const segmentCount = Number(segments?.n ?? 0);
      const status = classifyLesson({
        hasScript: row.scriptText !== null || row.boxFileId !== null,
        parsedAt: row.parsedAt,
        scriptUpdatedAt: row.scriptUpdatedAt,
        segmentCount,
      });
      const isSplit = status === "split" || status === "stale";
      const loss: ResplitLoss | null = isSplit
        ? { segments: segmentCount, translations: translationsOf.get(lessonId) ?? {}, activeClips: clipsOf.get(lessonId) ?? 0 }
        : null;
      return [{ lessonId, status, granularity: (segments?.granularity as SegmentGranularity | null) ?? null, loss }];
    });
  }
}
