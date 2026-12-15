// src/modules/quiz/index.ts
// Quiz translation module — interim, fully detachable (see README.md).
// The app plugs it in with one line in app.ts: `await app.register(quizModule)`.
// It wires its own pieces here (not in plugins/container.ts) from services the
// app already exposes, and stores nothing of its own in the database.
import type { FastifyInstance } from "fastify";
import { BoxQuizWorkbookStore } from "./BoxQuizWorkbookStore.js";
import { DbQuizCourseContext } from "./DbQuizCourseContext.js";
import { MondayQuizSource } from "./MondayQuizSource.js";
import { QuizJobResumer } from "./QuizJobResumer.js";
import { QuizWorkbookAuditCheck } from "./QuizWorkbookAuditCheck.js";
import { quizRoutes } from "./quiz.route.js";
import type { QuizJobDeps } from "./quizTranslationJob.js";

export async function quizModule(app: FastifyInstance): Promise<void> {
  const deps: QuizJobDeps = {
    db: app.db,
    translationService: app.translationService,
    translationReviewer: app.translationReviewer,
    courseContext: new DbQuizCourseContext(app.db),
    source: new MondayQuizSource(app.mondayBoardReader),
    output: new BoxQuizWorkbookStore(app.fileStorageService),
  };
  // The course audit also checks the quiz workbook is in Box (translated languages).
  app.courseAuditChecks.push(new QuizWorkbookAuditCheck());
  // Quiz jobs a restart interrupted are resumed at startup (resumeInterruptedJobs).
  app.jobResumers.push(new QuizJobResumer(deps));
  await app.register(quizRoutes(deps));
}
