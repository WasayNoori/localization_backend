import type { IJobResumer } from "../../interfaces/IJobResumer.js";
import { enqueueCourseTranslationJob, type CourseTranslationJobDeps, type ProcessingJob } from "./courseTranslationJob.js";

/** Course translate jobs: re-running in their recorded mode ("missing" by default) continues where they stopped. */
export class CourseTranslationJobResumer implements IJobResumer {
  constructor(private readonly deps: CourseTranslationJobDeps) {}

  canResume(job: ProcessingJob): boolean {
    return job.scope === "course" && job.type === "translate";
  }

  async resume(job: ProcessingJob): Promise<void> {
    enqueueCourseTranslationJob(this.deps, job);
  }
}
