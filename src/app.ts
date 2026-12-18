import Fastify, { type FastifyInstance } from "fastify";
import { container } from "./plugins/container.js";
import { auth } from "./plugins/auth.js";
import { courseLock } from "./plugins/course-lock.js";
import { swaggerDocs } from "./plugins/swagger.js";
import { frontend } from "./plugins/frontend.js";
import { routes } from "./routes/index.js";
import { jobResume } from "./plugins/job-resume.js";
import { quizModule } from "./modules/quiz/index.js";
import { mondayOutlineModule } from "./modules/monday-outline/index.js";
import { localAuthModule } from "./modules/local-auth/index.js";
import { API_PREFIX } from "./config/http.js";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  await app.register(container);
  // Swagger UI at /api/docs — outside the api scope below, so it needs no login.
  await app.register(swaggerDocs);
  // Everything the frontend calls: /api/*, every route behind auth.
  await app.register(api, { prefix: API_PREFIX });
  // Last: resumes interrupted jobs on ready, once every module has added its resumer.
  await app.register(jobResume);
  // The landing site: the frontend's static build at /, with SPA fallback.
  await app.register(frontend);

  return app;
}

/**
 * The API as one encapsulated scope (like an ASP.NET Core MapGroup("/api")):
 * the auth hook registered here applies to these routes only, not to the
 * frontend's files or Swagger.
 */
async function api(app: FastifyInstance): Promise<void> {
  await app.register(auth);
  // Released courses are read-only for every route below (fail-safe; see docs/decisions.md).
  await app.register(courseLock);
  // Detachable module: interim logins until Entra ID (see src/modules/local-auth/README.md).
  await app.register(localAuthModule);
  await app.register(routes);
  // Detachable module: remove this line and src/modules/quiz to take quiz translation out.
  await app.register(quizModule);
  // Detachable module: remove this line and src/modules/monday-outline to take it out.
  await app.register(mondayOutlineModule);
}
