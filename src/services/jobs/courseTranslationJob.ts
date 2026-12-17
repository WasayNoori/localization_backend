// src/services/jobs/courseTranslationJob.ts
import { eq } from "drizzle-orm";
import { processingJobs, type ProcessingJobProgress } from "../../db/schema.js";
import { assertCourseSplit } from "../readiness/lessonReadiness.js";
import { checkLessonTerms } from "../terms/checkLessonTerms.js";
import { listTerms } from "../terms/termCatalog.js";
import {
  assertTranslatableCourse,
  courseLessonOrder,
  translateCourseLessons,
  type CourseTranslationMode,
} from "../translation/translateCourseLessons.js";
import type { TranslateLessonDeps } from "../translation/translateLessonSegments.js";
import { translateCourseScaffolding } from "../translation/translateScaffolding.js";
import { enqueueOnCourseQueue, findActiveCourseJob, JobConflictError } from "./courseJobQueue.js";
import { resumeNotes } from "./resumeInterruptedJobs.js";

export { JobConflictError };

export type ProcessingJob = typeof processingJobs.$inferSelect;

export type CourseTranslationJobDeps = TranslateLessonDeps;

export interface CourseTranslationOptions {
  mode?: CourseTranslationMode;
}

/**
 * "Translate this course into one language" as a processing_jobs row, run in
 * the background in this process. Returns at once; poll GET /jobs/:jobId.
 * Every lesson must already be split (the split job) — otherwise refused
 * with LessonsNotSplitError before any work; translation never splits.
 * Steps: (1) decide the senses of ambiguous terms (shared by all languages;
 * only what isn't decided); (2) the scaffolding (course/section/lesson names,
 * descriptions — missing or stale only); (3) the scripts. One active job per
 * course + language; it waits on the course queue behind split and other
 * translate jobs.
 */
export async function startCourseTranslationJob(
  deps: CourseTranslationJobDeps,
  courseId: string,
  targetLanguage: string,
  options: CourseTranslationOptions = {}
): Promise<ProcessingJob> {
  const { db } = deps;
  await assertTranslatableCourse(db, courseId, targetLanguage);
  await assertCourseSplit(deps.lessonReadiness, courseId);

  const active = await findActiveCourseJob(db, courseId, ["translate"], targetLanguage);
  if (active) throw new JobConflictError(active);

  const total = (await courseLessonOrder(db, courseId)).length;
  const [job] = await db
    .insert(processingJobs)
    .values({
      scope: "course",
      targetId: courseId,
      type: "translate",
      targetLanguage,
      status: "pending",
      progress: {
        total,
        succeeded: [],
        failed: [],
        skipped: [],
        phase: "queued",
        options: { mode: options.mode ?? "missing" },
      },
    })
    .returning();

  enqueueCourseTranslationJob(deps, job);
  return job;
}

/**
 * Queues an existing job row on the course queue and runs it — for a new job
 * and for one resumed after a restart (same row, no conflict check: the row
 * is the active job).
 */
export function enqueueCourseTranslationJob(deps: CourseTranslationJobDeps, job: ProcessingJob): void {
  enqueueOnCourseQueue(job.targetId, () => runCourseTranslationJob(deps, job));
}

async function runCourseTranslationJob(deps: CourseTranslationJobDeps, job: ProcessingJob): Promise<void> {
  const { db } = deps;
  const language = job.targetLanguage!;
  const mode = (job.progress.options?.mode as CourseTranslationMode | undefined) ?? "missing";
  let progress: ProcessingJobProgress = { ...job.progress, notes: resumeNotes(job.progress), review: [] };
  const save = (status: string) =>
    db.update(processingJobs).set({ progress, status, updatedAt: new Date() }).where(eq(processingJobs.id, job.id));

  try {
    // Checked again at run time: a queued or resumed job may find a script changed since it was started.
    progress = { ...progress, phase: "checking lessons are split" };
    await save("running");
    await assertCourseSplit(deps.lessonReadiness, job.targetId);

    // 1. Ambiguous terms: decide the sense per segment (Claude; undecided only) so
    // translation can send DeepL the matching instructions.
    if (deps.termSenseResolver) {
      const terms = await listTerms(db, { activeOnly: true });
      if (terms.length) {
        progress = { ...progress, phase: "checking ambiguous terms" };
        await save("running");
        let asked = 0;
        let unclear = 0;
        for (const lessonId of await courseLessonOrder(db, job.targetId)) {
          const t = await checkLessonTerms({ db, termSenseResolver: deps.termSenseResolver }, lessonId, { terms });
          asked += t.asked;
          unclear += t.outcomes.unclear;
          if (t.error) progress.notes!.push({ lessonId, note: `ambiguous-term check failed (translated without those instructions): ${t.error}` });
          else if (t.outcomes.unclear) progress.notes!.push({ lessonId, note: `${t.outcomes.unclear} ambiguous term(s) unclear — DeepL decides; see the lesson page` });
        }
        progress = { ...progress, stats: { termsChecked: asked, termsUnclear: unclear } };
      }
    }

    // 2. Scaffolding — names and descriptions (missing or stale only).
    progress = { ...progress, phase: "translating names and descriptions" };
    await save("running");
    try {
      const sc = await translateCourseScaffolding(deps, job.targetId, language, "missing");
      if (sc.review.flagged) progress.notes!.push({ lessonId: "", note: `${sc.review.flagged} name/description translation(s) flagged by the reviewer — see the course page` });
      if (sc.review.error) progress.notes!.push({ lessonId: "", note: `scaffolding review failed (translations saved, unreviewed): ${sc.review.error}` });
    } catch (err) {
      progress.notes!.push({ lessonId: "", note: `names and descriptions not translated: ${err instanceof Error ? err.message : String(err)}` });
    }

    // 3. Scripts.
    progress = { ...progress, phase: "translating scripts" };
    await save("running");
    const result = await translateCourseLessons(deps, job.targetId, language, {
      mode,
      onProgress: async (p) => {
        progress = { ...progress, succeeded: p.succeeded, failed: p.failed, skipped: p.skipped };
        await save("running");
      },
    });
    const { stopped: _stopped, lengthWarnings, ...lessonsProgress } = result;
    for (const w of lengthWarnings) {
      progress.notes!.push({ lessonId: w.lessonId, note: `${w.count} segment translation(s) look truncated after retries — no audio until retranslated; see the lesson page` });
    }
    progress = { ...progress, ...lessonsProgress, phase: "done" };
    // Settled rule (pipeline-flow.md): any failed lesson → "failed"; succeeded still lists what was done.
    await save(progress.failed.length ? "failed" : "completed");
  } catch (err) {
    progress = { ...progress, error: err instanceof Error ? err.message : String(err) };
    await save("failed");
    throw err;
  }
}
