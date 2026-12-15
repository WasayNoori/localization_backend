import type { processingJobs } from "../db/schema.js";

type ProcessingJob = typeof processingJobs.$inferSelect;

/**
 * Puts one kind of processing job, interrupted by a server restart, back on
 * its queue. Each job kind registers one in `app.jobResumers` (core in
 * container.ts, modules in their own plugin); resumeInterruptedJobs picks the
 * first that accepts a job at startup.
 */
export interface IJobResumer {
  /** True for the job kinds (scope/type) this resumer runs. */
  canResume(job: ProcessingJob): boolean;
  /**
   * Re-enqueues the existing row (same id) and returns once it's queued. To
   * refuse (e.g. the voice changed), throw JobNotResumableError before
   * enqueueing — the job is then marked failed with that message.
   */
  resume(job: ProcessingJob): Promise<void>;
}

export class JobNotResumableError extends Error {}
