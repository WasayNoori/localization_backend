import type { IJobResumer } from "../../interfaces/IJobResumer.js";
import type { ProcessingJob } from "./courseTranslationJob.js";
import { enqueueCourseSplitJob, SPLIT_JOB_TYPE, type CourseSplitJobDeps } from "./courseSplitJob.js";

/** Course split jobs: the run re-plans from readiness, so lessons split before the restart are skipped. */
export class CourseSplitJobResumer implements IJobResumer {
  constructor(private readonly deps: CourseSplitJobDeps) {}

  canResume(job: ProcessingJob): boolean {
    return job.scope === "course" && job.type === SPLIT_JOB_TYPE;
  }

  async resume(job: ProcessingJob): Promise<void> {
    enqueueCourseSplitJob(this.deps, job);
  }
}
