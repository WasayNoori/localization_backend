// src/services/jobs/courseSplitJob.ts
import { eq } from "drizzle-orm";
import { courses, processingJobs, type ProcessingJobProgress, type SegmentGranularity } from "../../db/schema.js";
import type { ILessonReadinessService } from "../../interfaces/ILessonReadinessService.js";
import type { IScriptProofreader } from "../../interfaces/IScriptProofreader.js";
import { parseLessonSegments, type ParseLessonDeps } from "../parsing/parseLessonSegments.js";
import { planCourseSplit, type CourseSplitOptions, type CourseSplitPlan } from "../parsing/planCourseSplit.js";
import { proofreadableLessons, proofreadScript, SEGMENT_JOB_TYPES } from "../parsing/splitLesson.js";
import { enqueueOnCourseQueue, findActiveCourseJob, JobConflictError } from "./courseJobQueue.js";
import { resumeNotes } from "./resumeInterruptedJobs.js";

type ProcessingJob = typeof processingJobs.$inferSelect;

export const SPLIT_JOB_TYPE = "parse";

export type CourseSplitJobDeps = ParseLessonDeps & {
  lessonReadiness: ILessonReadinessService;
  /** Required for proofread: true. */
  scriptProofreader?: IScriptProofreader;
};

export class CourseSplitError extends Error {
  constructor(
    public readonly statusCode: 400 | 404,
    message: string
  ) {
    super(message);
  }
}

/** What the job would do with each lesson, and what re-splits delete — the dryRun answer. Changes nothing. */
export async function previewCourseSplit(deps: CourseSplitJobDeps, courseId: string, options: CourseSplitOptions): Promise<CourseSplitPlan> {
  await assertCourse(deps, courseId, options);
  return planFor(deps, courseId, options);
}

/**
 * Starts "split this course's scripts into segments" as a processing_jobs row
 * (type "parse", no language) and runs it in this process. Returns at once;
 * poll GET /jobs/:jobId. Per lesson in course order (planCourseSplit): not
 * split → proofread (optional) and split; stale → the same, only with
 * resplitStale; split or no script → skipped. Refused (JobConflictError)
 * while a split, translate or generate job is pending or running for the
 * course: splitting deletes segments those jobs work on.
 */
export async function startCourseSplitJob(deps: CourseSplitJobDeps, courseId: string, options: CourseSplitOptions): Promise<ProcessingJob> {
  const { db } = deps;
  await assertCourse(deps, courseId, options);
  const active = await findActiveCourseJob(db, courseId, [SPLIT_JOB_TYPE, ...SEGMENT_JOB_TYPES]);
  if (active) throw new JobConflictError(active);

  const total = (await deps.lessonReadiness.forCourse(courseId)).length;
  const [job] = await db
    .insert(processingJobs)
    .values({
      scope: "course",
      targetId: courseId,
      type: SPLIT_JOB_TYPE,
      targetLanguage: null,
      status: "pending",
      progress: {
        total,
        succeeded: [],
        failed: [],
        skipped: [],
        phase: "queued",
        options: {
          proofread: String(options.proofread),
          resplitStale: String(options.resplitStale),
          ...(options.granularity ? { granularity: options.granularity } : {}),
        },
      },
    })
    .returning();

  enqueueCourseSplitJob(deps, job);
  return job;
}

/** Queues an existing job row on the course queue — a new job, or one resumed after a restart (lessons already split are skipped). */
export function enqueueCourseSplitJob(deps: CourseSplitJobDeps, job: ProcessingJob): void {
  enqueueOnCourseQueue(job.targetId, () => runCourseSplitJob(deps, job));
}

/** The options a job was started with, from progress.options. */
export function splitOptionsOf(job: ProcessingJob): CourseSplitOptions {
  const o = job.progress.options ?? {};
  return {
    proofread: o.proofread === "true",
    resplitStale: o.resplitStale === "true",
    granularity: o.granularity as SegmentGranularity | undefined,
  };
}

async function assertCourse(deps: CourseSplitJobDeps, courseId: string, options: CourseSplitOptions): Promise<void> {
  const [course] = await deps.db.select({ id: courses.id }).from(courses).where(eq(courses.id, courseId)).limit(1);
  if (!course) throw new CourseSplitError(404, `No course with id "${courseId}"`);
  if (options.proofread && !deps.scriptProofreader) throw new CourseSplitError(400, "Proofreading isn't configured");
}

async function planFor(deps: CourseSplitJobDeps, courseId: string, options: CourseSplitOptions): Promise<CourseSplitPlan> {
  const readiness = await deps.lessonReadiness.forCourse(courseId);
  const proofreadable = options.proofread ? await proofreadableLessons(deps.db, readiness.map((r) => r.lessonId)) : new Set<string>();
  return planCourseSplit(readiness, options, proofreadable);
}

async function runCourseSplitJob(deps: CourseSplitJobDeps, job: ProcessingJob): Promise<void> {
  const { db } = deps;
  const options = splitOptionsOf(job);
  let progress: ProcessingJobProgress = {
    ...job.progress,
    phase: "splitting",
    notes: resumeNotes(job.progress),
    review: [],
    stats: { proofread: 0, fixesApplied: 0, split: 0, resplit: 0 },
  };
  const save = (status: string) =>
    db.update(processingJobs).set({ progress, status, updatedAt: new Date() }).where(eq(processingJobs.id, job.id));

  try {
    await save("running");
    // Planned at run time, not at start: a resumed job sees what's already split.
    const plan = await planFor(deps, job.targetId, options);
    progress.total = plan.lessons.length;

    for (const lesson of plan.lessons) {
      if (lesson.action === "skip") {
        progress.skipped = [...(progress.skipped ?? []), { lessonId: lesson.lessonId, reason: lesson.reason! }];
        await save("running");
        continue;
      }
      if (lesson.proofread) {
        try {
          const outcome = await proofreadScript(db, deps.scriptProofreader!, lesson.lessonId);
          progress.stats!.proofread++;
          progress.stats!.fixesApplied += outcome.fixesApplied;
          progress.review = [...(progress.review ?? []), ...outcome.review];
        } catch (err) {
          // Split anyway, from the script as it is.
          progress.notes!.push({ lessonId: lesson.lessonId, note: `proofreading failed (split without it): ${errorText(err)}` });
        }
      }
      try {
        await parseLessonSegments(deps, lesson.lessonId, { granularity: lesson.granularity! });
        progress.stats![lesson.action]++;
        progress.succeeded = [...progress.succeeded, lesson.lessonId];
      } catch (err) {
        progress.failed = [...progress.failed, { lessonId: lesson.lessonId, error: `splitting failed: ${errorText(err)}` }];
      }
      await save("running");
    }

    progress = { ...progress, phase: "done" };
    // Same rule as the other course jobs: any failed lesson → "failed"; succeeded still lists what was done.
    await save(progress.failed.length ? "failed" : "completed");
  } catch (err) {
    progress = { ...progress, error: errorText(err) };
    await save("failed");
    throw err;
  }
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
