// src/services/jobs/resumeInterruptedJobs.ts
import { asc, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { processingJobs, type ProcessingJobProgress } from "../../db/schema.js";
import { JobNotResumableError, type IJobResumer } from "../../interfaces/IJobResumer.js";
import type { ProcessingJob } from "./courseTranslationJob.js";

/** A job interrupted more often than this is failed instead (crash-loop guard). */
export const MAX_RESUMES = 3;

const RESUME_NOTE = "Resumed after a server restart";

/** The "Resumed after a server restart at …" notes of a job — kept when a run resets its notes. */
export function resumeNotes(progress: ProcessingJobProgress): NonNullable<ProcessingJobProgress["notes"]> {
  return (progress.notes ?? []).filter((n) => n.lessonId === "" && n.note.startsWith(RESUME_NOTE));
}

export type ResumeOutcome = { job: ProcessingJob; resumed: boolean; reason: string };

/**
 * Jobs run in-process, so a restart kills them mid-way. Called once at
 * startup (onReady — after every module has registered its resumer): each job
 * still pending/running, oldest first so each course's queue keeps its order,
 * is re-enqueued by the resumer that accepts it — same row, same id, with
 * progress.resumes counted and a note. All job kinds are resumable by
 * re-running (they skip what's already done). Failed instead, with the reason
 * in progress.error: no resumer for the type, more than MAX_RESUMES restarts,
 * or the resumer refused (JobNotResumableError).
 */
export async function resumeInterruptedJobs(db: Database, resumers: IJobResumer[]): Promise<ResumeOutcome[]> {
  const stuck = await db
    .select()
    .from(processingJobs)
    .where(inArray(processingJobs.status, ["pending", "running"]))
    .orderBy(asc(processingJobs.createdAt));

  const outcomes: ResumeOutcome[] = [];
  for (const job of stuck) {
    const resumer = resumers.find((r) => r.canResume(job));
    if (!resumer) {
      await failJob(db, job, "Interrupted: the server restarted while this job was running. Start it again to continue.");
      outcomes.push({ job, resumed: false, reason: `no resumer for job type "${job.type}"` });
      continue;
    }
    const resumes = job.progress.resumes ?? 0;
    if (resumes >= MAX_RESUMES) {
      const reason = "Interrupted repeatedly by restarts — start it again to continue";
      await failJob(db, job, reason);
      outcomes.push({ job, resumed: false, reason });
      continue;
    }

    // Per-run lists start over: the run re-checks every lesson and fills them again.
    const { error: _error, audit: _audit, ...kept } = job.progress;
    const progress: ProcessingJobProgress = {
      ...kept,
      succeeded: [],
      failed: [],
      skipped: [],
      phase: "queued",
      resumes: resumes + 1,
      notes: [...(job.progress.notes ?? []), { lessonId: "", note: `${RESUME_NOTE} at ${new Date().toISOString()}` }],
    };
    // Written before enqueueing, so the run's own first save can't be overtaken.
    await db.update(processingJobs).set({ status: "pending", progress, updatedAt: new Date() }).where(eq(processingJobs.id, job.id));
    try {
      await resumer.resume({ ...job, status: "pending", progress });
      outcomes.push({ job, resumed: true, reason: `resume ${resumes + 1} of ${MAX_RESUMES}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const reason = err instanceof JobNotResumableError ? message : `Not resumed: ${message}`;
      await failJob(db, job, reason);
      outcomes.push({ job, resumed: false, reason });
    }
  }
  return outcomes;
}

async function failJob(db: Database, job: ProcessingJob, error: string): Promise<void> {
  await db
    .update(processingJobs)
    .set({ status: "failed", progress: { ...job.progress, error }, updatedAt: new Date() })
    .where(eq(processingJobs.id, job.id));
}
