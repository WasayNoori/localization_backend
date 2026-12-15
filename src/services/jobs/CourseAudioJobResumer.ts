import { JobNotResumableError, type IJobResumer } from "../../interfaces/IJobResumer.js";
import { VoiceNotConfiguredError } from "../../interfaces/IvoiceSettingsProvider.js";
import { enqueueCourseAudioJob, textOnlyOf, type CourseAudioJobDeps } from "./courseAudioJob.js";
import type { ProcessingJob } from "./courseTranslationJob.js";

/**
 * Course generate jobs: re-running only makes the missing clips. A clips job
 * that already started is resumed only while its language still has the
 * voice it started with (progress.options.voiceId) — otherwise one course
 * would end up in two voices. Text-only jobs and jobs that never started
 * (no voiceId yet) skip the check.
 */
export class CourseAudioJobResumer implements IJobResumer {
  constructor(private readonly deps: CourseAudioJobDeps) {}

  canResume(job: ProcessingJob): boolean {
    return job.scope === "course" && job.type === "generate";
  }

  async resume(job: ProcessingJob): Promise<void> {
    const options = job.progress.options ?? {};
    if (!options.boxFolderId) throw new JobNotResumableError("Not resumed: the job has no Box folder recorded");
    const language = job.targetLanguage!;
    if (!textOnlyOf(job) && options.voiceId) {
      let current: string;
      try {
        current = (await this.deps.voiceSettingsProvider.getSettings(language)).voiceId;
      } catch (err) {
        if (err instanceof VoiceNotConfiguredError) {
          throw new JobNotResumableError(`Not resumed: ${language} no longer has a voice configured (was ${options.voiceId})`);
        }
        throw err;
      }
      if (current !== options.voiceId) {
        throw new JobNotResumableError(`Not resumed: the voice for ${language} changed since this job started (${options.voiceId} → ${current})`);
      }
    }
    enqueueCourseAudioJob(this.deps, job);
  }
}
