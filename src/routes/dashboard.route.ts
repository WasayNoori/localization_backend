// src/routes/dashboard.route.ts
import type { FastifyInstance } from "fastify";

export async function dashboardRoute(app: FastifyInstance) {
  app.get(
    "/dashboard",
    {
      schema: {
        description:
          "The console's home page in one read-only call. inProgress: pending/running jobs across every course (oldest first). " +
          "recentlyCompleted: last 10 completed jobs. attention: newest job of a kind failed, newest audio audit with problems (missing work alone isn't one), " +
          "lessons whose script changed after the split, Claude-flagged names — each with courseId/language/jobId for a link. " +
          "courses: per course readiness counts and per language translated/audioReady/scaffolding/audit/latest job status. " +
          "usage.deeplBilledCharactersThisMonth: DeepL billed characters on segment translations stored this month (UTC). " +
          "ElevenLabs usage stays on GET /tts/usage.",
        security: [{ apiKey: [] }],
      },
    },
    async () => app.dashboardService.get()
  );
}
