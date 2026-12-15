import fp from "fastify-plugin";
import type { FastifyInstance } from "fastify";
import { resumeInterruptedJobs } from "../services/jobs/resumeInterruptedJobs.js";

/**
 * Startup: resume the processing jobs a restart interrupted. Runs on onReady —
 * after every plugin and module is registered, so module resumers
 * (app.jobResumers) are in — and before the server starts listening.
 */
export const jobResume = fp(async (app: FastifyInstance) => {
  app.addHook("onReady", async () => {
    const outcomes = await resumeInterruptedJobs(app.db, app.jobResumers);
    for (const { job, resumed, reason } of outcomes) {
      const line = `Job ${job.id} (${job.type} ${job.targetId}/${job.targetLanguage ?? "-"}): ${resumed ? "resumed" : "failed"} — ${reason}`;
      if (resumed) app.log.info(line);
      else app.log.warn(line);
    }
  });
});
