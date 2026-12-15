import type { IJobResumer } from "../../interfaces/IJobResumer.js";
import type { ProcessingJob } from "../../services/jobs/courseTranslationJob.js";
import { enqueueQuizTranslationJob, QUIZ_JOB_TYPE, type QuizJobDeps } from "./quizTranslationJob.js";

/** Quiz jobs are stateless (read board → translate → write workbook): a resumed one starts over. */
export class QuizJobResumer implements IJobResumer {
  constructor(private readonly deps: QuizJobDeps) {}

  canResume(job: ProcessingJob): boolean {
    return job.scope === "course" && job.type === QUIZ_JOB_TYPE;
  }

  async resume(job: ProcessingJob): Promise<void> {
    enqueueQuizTranslationJob(this.deps, job);
  }
}
