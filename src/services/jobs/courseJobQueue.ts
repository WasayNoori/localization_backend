// src/services/jobs/courseJobQueue.ts
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { processingJobs } from "../../db/schema.js";

type ProcessingJob = typeof processingJobs.$inferSelect;

/**
 * Course translate and split ("parse") jobs of one course run one after
 * another in this process, in the order they were started, so a split and a
 * translation never work on the same course at once. A job waiting its turn
 * is "pending". (Audio jobs keep their own queue — courseAudioJob.ts.)
 */
const courseQueues = new Map<string, Promise<void>>();

/** Runs `run` after the course's queued jobs. `run` records its own failure; errors are swallowed here. */
export function enqueueOnCourseQueue(courseId: string, run: () => Promise<void>): void {
  const previous = courseQueues.get(courseId) ?? Promise.resolve();
  const mine = previous.then(run).catch(() => {
    // The job's run function saves its own failure on the job row.
  });
  courseQueues.set(courseId, mine);
  void mine.finally(() => {
    if (courseQueues.get(courseId) === mine) courseQueues.delete(courseId);
  });
}

/** A pending or running course-scope job of one of these types (any language unless `language` is given); null if none. */
export async function findActiveCourseJob(
  db: Database,
  courseId: string,
  types: string[],
  language?: string
): Promise<ProcessingJob | null> {
  const [active] = await db
    .select()
    .from(processingJobs)
    .where(
      and(
        eq(processingJobs.scope, "course"),
        inArray(processingJobs.type, types),
        eq(processingJobs.targetId, courseId),
        ...(language !== undefined ? [eq(processingJobs.targetLanguage, language)] : []),
        inArray(processingJobs.status, ["pending", "running"])
      )
    )
    .limit(1);
  return active ?? null;
}

/** Another job blocks this one (same course + language, or a split vs a translate/generate). Routes answer 409 with the job. */
export class JobConflictError extends Error {
  constructor(public readonly job: ProcessingJob) {
    super(`A ${job.type} job for ${job.targetId}${job.targetLanguage ? ` (${job.targetLanguage})` : ""} is already ${job.status}`);
  }
}
