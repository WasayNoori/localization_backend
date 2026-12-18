// src/services/dashboard/DbDashboardService.ts
import { and, asc, desc, eq, gte, inArray, sql, sum } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import {
  courseLessons,
  courses,
  courseSections,
  courseTranslations,
  lessons,
  lessonTranslations,
  processingJobs,
  sectionTranslations,
  segmentTranslations,
} from "../../db/schema.js";
import type {
  AttentionItem,
  Dashboard,
  DashboardCourse,
  DashboardJob,
  DashboardLanguage,
  IDashboardService,
} from "../../interfaces/IDashboardService.js";
import type { CourseReadinessCounts, ILessonReadinessService } from "../../interfaces/ILessonReadinessService.js";
import { listCourses } from "../catalog/listCourses.js";
import { courseTitlesStale, lessonTitlesStale } from "../translation/translateScaffolding.js";

const RECENT_LIMIT = 10;
const NO_LESSONS: CourseReadinessCounts = { total: 0, split: 0, notSplit: 0, stale: 0, noScript: 0 };

/** "segments" / "script" for generate jobs that write text files only; "" otherwise. Part of a job's kind. */
const textOnlyKind = sql<string>`coalesce(${processingJobs.progress}->'options'->>'segmentsOnly', '') || coalesce(${processingJobs.progress}->'options'->>'scriptOnly', '')`;

const jobColumns = {
  id: processingJobs.id,
  courseId: processingJobs.targetId,
  courseName: courses.courseName,
  type: processingJobs.type,
  targetLanguage: processingJobs.targetLanguage,
  status: processingJobs.status,
  progress: processingJobs.progress,
  createdAt: processingJobs.createdAt,
  updatedAt: processingJobs.updatedAt,
};

interface ScaffoldingTally {
  translated: number;
  flagged: number;
}

/**
 * A fixed number of queries whatever the course count (no per-course loop):
 * active jobs, recent jobs, newest job per kind, course list + coverage
 * (listCourses), readiness counts, scaffolding rows per entity, DeepL total.
 */
export class DbDashboardService implements IDashboardService {
  constructor(
    private readonly db: Database,
    private readonly readiness: ILessonReadinessService
  ) {}

  async get(): Promise<Dashboard> {
    const { db } = this;
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);

    const [inProgress, recentlyCompleted, latest, courseList, readiness, scaffolding, deepl] = await Promise.all([
      db
        .select(jobColumns)
        .from(processingJobs)
        .leftJoin(courses, eq(courses.id, processingJobs.targetId))
        .where(and(eq(processingJobs.scope, "course"), inArray(processingJobs.status, ["pending", "running"])))
        .orderBy(asc(processingJobs.createdAt)),
      db
        .select(jobColumns)
        .from(processingJobs)
        .leftJoin(courses, eq(courses.id, processingJobs.targetId))
        .where(and(eq(processingJobs.scope, "course"), eq(processingJobs.status, "completed")))
        .orderBy(desc(processingJobs.updatedAt))
        .limit(RECENT_LIMIT),
      // Newest job per course + type + language (+ text-only flavour): what's current for each kind of work.
      db
        .selectDistinctOn([processingJobs.targetId, processingJobs.type, processingJobs.targetLanguage, textOnlyKind], {
          ...jobColumns,
          textOnly: textOnlyKind,
        })
        .from(processingJobs)
        .leftJoin(courses, eq(courses.id, processingJobs.targetId))
        .where(eq(processingJobs.scope, "course"))
        .orderBy(processingJobs.targetId, processingJobs.type, processingJobs.targetLanguage, textOnlyKind, desc(processingJobs.createdAt)),
      listCourses(db),
      this.readiness.countsByCourse(),
      this.scaffoldingByCourse(),
      db
        .select({ n: sum(segmentTranslations.billedCharacters) })
        .from(segmentTranslations)
        .where(gte(segmentTranslations.createdAt, monthStart)),
    ]);

    const languagesOf = new Map<string, Map<string, DashboardLanguage>>();
    const languageOf = (courseId: string, language: string): DashboardLanguage => {
      const perCourse = languagesOf.get(courseId) ?? new Map<string, DashboardLanguage>();
      languagesOf.set(courseId, perCourse);
      let entry = perCourse.get(language);
      if (!entry) {
        entry = { language, translated: 0, audioReady: 0, lessonsComplete: 0, scaffolding: language === "en" ? null : { translated: 0, flagged: 0 }, audit: null, latestJobs: {} };
        perCourse.set(language, entry);
      }
      return entry;
    };

    const attention: AttentionItem[] = [];
    const courseNames = new Map(courseList.map((c) => [c.id, c.courseName]));

    // Newest finish of a completed job per course × language (text-only runs don't change what an audit checks).
    const lastCompleted = new Map<string, Date>();
    for (const job of latest) {
      if (job.status !== "completed" || !job.targetLanguage || job.textOnly) continue;
      const key = `${job.courseId}:${job.targetLanguage}`;
      const prev = lastCompleted.get(key);
      if (!prev || job.updatedAt > prev) lastCompleted.set(key, job.updatedAt);
    }

    for (const job of latest) {
      const courseName = job.courseName ?? job.courseId;
      // A job failed only by its audit's problems is the audit-failed item below, not a second one.
      const auditOnly = job.status === "failed" && !job.progress.error && !job.progress.failed?.length && !!job.progress.audit?.problems.length;
      if (job.status === "failed" && !auditOnly) {
        const p = job.progress;
        attention.push({
          kind: "failed-job",
          courseId: job.courseId,
          courseName,
          language: job.targetLanguage,
          count: p.failed?.length ?? 0,
          detail: p.error ?? (p.failed?.length ? `${p.failed.length} lesson(s) failed: ${p.failed[0].error}` : "failed"),
          jobId: job.id,
        });
      }
      if (!job.targetLanguage || job.textOnly) continue;
      const entry = languageOf(job.courseId, job.targetLanguage);
      // An audio job failed only by its audit shows in the audit, not again as a failed job.
      entry.latestJobs[job.type] = auditOnly ? "completed" : job.status;
      const audit = job.type === "generate" ? job.progress.audit : undefined;
      if (audit) {
        // A job that finished after the audit (quiz, translation, audio) may have fixed what it found.
        const outdated = (lastCompleted.get(`${job.courseId}:${job.targetLanguage}`)?.getTime() ?? 0) > new Date(audit.checkedAt).getTime();
        entry.audit = { ok: audit.ok, problems: audit.problems.length, missing: missingLessons(audit), checkedAt: audit.checkedAt, outdated };
        // Missing work isn't an attention item — the course's next step already says what to do. Nor is an out-of-date audit.
        if (audit.problems.length && !outdated) {
          attention.push({
            kind: "audit-failed",
            courseId: job.courseId,
            courseName,
            language: job.targetLanguage,
            count: audit.problems.length,
            detail: audit.problems[0]?.problem ?? "audit did not pass",
            jobId: job.id,
          });
        }
      }
    }

    for (const [courseId, counts] of readiness) {
      if (counts.stale > 0) {
        attention.push({
          kind: "stale-lessons",
          courseId,
          courseName: courseNames.get(courseId) ?? courseId,
          language: null,
          count: counts.stale,
          detail: `${counts.stale} lesson script(s) changed after the split`,
          jobId: null,
        });
      }
    }

    for (const [courseId, perLanguage] of scaffolding) {
      for (const [language, tally] of perLanguage) {
        languageOf(courseId, language).scaffolding = tally;
        if (tally.flagged > 0) {
          attention.push({
            kind: "flagged-names",
            courseId,
            courseName: courseNames.get(courseId) ?? courseId,
            language,
            count: tally.flagged,
            detail: `Claude flagged ${tally.flagged} name(s) or description(s)`,
            jobId: null,
          });
        }
      }
    }

    const dashboardCourses: DashboardCourse[] = courseList.map((c) => {
      const en = languageOf(c.id, "en");
      en.translated = c.segmentCount;
      for (const cov of c.coverage) {
        const entry = languageOf(c.id, cov.language);
        entry.translated = cov.translated;
        entry.audioReady = cov.audioReady;
        entry.lessonsComplete = cov.lessonsComplete;
      }
      const languages = [...(languagesOf.get(c.id)?.values() ?? [])].sort((a, b) =>
        a.language === "en" ? -1 : b.language === "en" ? 1 : a.language.localeCompare(b.language)
      );
      return {
        id: c.id,
        courseName: c.courseName,
        status: c.status,
        boxFolderId: c.boxFolderId,
        mondayBoardId: c.mondayBoardId,
        sectionCount: c.sectionCount,
        lessonCount: c.lessonCount,
        segmentCount: c.segmentCount,
        scaffoldingTotal: 1 + c.sectionCount + c.lessonCount,
        readiness: readiness.get(c.id) ?? NO_LESSONS,
        languages,
      };
    });

    const ORDER: AttentionItem["kind"][] = ["failed-job", "audit-failed", "stale-lessons", "flagged-names"];
    attention.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.courseName.localeCompare(b.courseName));

    return {
      generatedAt: new Date(),
      inProgress: inProgress as DashboardJob[],
      recentlyCompleted: recentlyCompleted as DashboardJob[],
      attention,
      courses: dashboardCourses,
      usage: { deeplBilledCharactersThisMonth: Number(deepl[0]?.n ?? 0) },
    };
  }

  /** Current (English unchanged since) and flagged scaffolding translations per course × language. Three queries. */
  private async scaffoldingByCourse(): Promise<Map<string, Map<string, ScaffoldingTally>>> {
    const { db } = this;
    const [courseRows, sectionRows, lessonRows] = await Promise.all([
      db
        .select({
          courseId: courses.id,
          language: courseTranslations.targetLanguage,
          reviewStatus: courseTranslations.reviewStatus,
          sourceCourseName: courseTranslations.sourceCourseName,
          sourceDescription: courseTranslations.sourceDescription,
          courseName: courses.courseName,
          description: courses.description,
        })
        .from(courseTranslations)
        .innerJoin(courses, eq(courses.id, courseTranslations.courseId)),
      db
        .select({
          courseId: courseSections.courseId,
          language: sectionTranslations.targetLanguage,
          reviewStatus: sectionTranslations.reviewStatus,
          stale: sql<boolean>`${sectionTranslations.sourceTitle} <> ${courseSections.title}`,
        })
        .from(sectionTranslations)
        .innerJoin(courseSections, eq(courseSections.id, sectionTranslations.sectionId)),
      db
        .select({
          courseId: courseLessons.courseId,
          language: lessonTranslations.targetLanguage,
          reviewStatus: lessonTranslations.reviewStatus,
          sourceLessonName: lessonTranslations.sourceLessonName,
          sourceDescription: lessonTranslations.sourceDescription,
          lessonName: lessons.lessonName,
          description: lessons.description,
        })
        .from(lessonTranslations)
        .innerJoin(courseLessons, eq(courseLessons.lessonId, lessonTranslations.lessonId))
        .innerJoin(lessons, eq(lessons.id, lessonTranslations.lessonId)),
    ]);

    const result = new Map<string, Map<string, ScaffoldingTally>>();
    const add = (courseId: string, language: string, stale: boolean, reviewStatus: string | null) => {
      const perCourse = result.get(courseId) ?? new Map<string, ScaffoldingTally>();
      result.set(courseId, perCourse);
      const tally = perCourse.get(language) ?? { translated: 0, flagged: 0 };
      perCourse.set(language, tally);
      if (!stale) tally.translated++;
      if (reviewStatus === "flagged") tally.flagged++;
    };
    for (const r of courseRows) add(r.courseId, r.language, courseTitlesStale(r, r), r.reviewStatus);
    for (const r of sectionRows) add(r.courseId, r.language, !!r.stale, r.reviewStatus);
    for (const r of lessonRows) add(r.courseId, r.language, lessonTitlesStale(r, r), r.reviewStatus);
    return result;
  }
}

/** Lessons the audit lists as missing something (not done yet); course-level items (quiz, outline) count as one each. */
function missingLessons(audit: { missing?: { lessonIds: string[] }[] }): number {
  const lessons = new Set<string>();
  let courseLevel = 0;
  for (const m of audit.missing ?? []) {
    if (m.lessonIds.length) m.lessonIds.forEach((id) => lessons.add(id));
    else courseLevel++;
  }
  return lessons.size + courseLevel;
}
