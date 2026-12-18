import fp from "fastify-plugin";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

declare module "fastify" {
  interface FastifyContextConfig {
    /** Write route allowed on a Released course (editing its details, so it can be set back to Draft). */
    courseLockExempt?: boolean;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Released courses are read-only: every POST/PUT/PATCH/DELETE naming a course
 * (`:courseId`, or `id` in the POST /courses/import body), lesson
 * (`:lessonId`) or segment (`:segmentId`) of a Released course gets 409.
 * Reads, audits and the course's details (to set it back to Draft) stay open;
 * a request that itself sets status "Draft" passes. Like an ASP.NET Core
 * action filter applied to the whole /api group.
 */
export const courseLock = fp(async (app: FastifyInstance) => {
  app.addHook("preHandler", async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return;
    if (request.routeOptions.config?.courseLockExempt) return;

    const params = (request.params ?? {}) as Record<string, string | undefined>;
    const body = (request.body && typeof request.body === "object" ? request.body : {}) as Record<string, unknown>;
    if (body.status === "Draft") return;

    const isImport = request.routeOptions.url?.endsWith("/courses/import") ?? false;
    const courseId = params.courseId ?? (isImport && typeof body.id === "string" ? body.id : undefined);
    const segmentId = params.segmentId && UUID.test(params.segmentId) ? params.segmentId : undefined;
    if (!courseId && !params.lessonId && !segmentId) return;

    const course = await app.courseLock.releasedCourse({ courseId, lessonId: params.lessonId, segmentId });
    if (course) {
      return reply.code(409).send({
        error: "CourseReleased",
        message: `"${course.courseName}" is Released, so it can't be changed — set it to Draft (Edit details) first`,
      });
    }
  });
});
