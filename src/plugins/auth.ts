import fp from "fastify-plugin";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthUser } from "../interfaces/IRequestAuthenticator.js";

declare module "fastify" {
  interface FastifyRequest {
    /** Set by the auth hook on every non-public route; null only on public ones. */
    user: AuthUser | null;
  }
  interface FastifyContextConfig {
    /** Route needs no login (e.g. POST /auth/login, GET /health). */
    public?: boolean;
  }
}

/**
 * Every request must be authenticated by one of `app.authenticators` (API key
 * from container.ts; session cookie from modules/local-auth) — except
 * routes with `config: { public: true }`. Registered inside the /api scope
 * (app.ts), so the frontend's files and Swagger (/api/docs) aren't gated. Like an ASP.NET Core
 * authentication middleware with several schemes plus [AllowAnonymous].
 */
export const auth = fp(async (app: FastifyInstance) => {
  app.decorateRequest("user", null);

  app.addHook("onRequest", async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.routeOptions.config?.public) return;

    for (const authenticator of app.authenticators) {
      const user = await authenticator.authenticate(request);
      if (user) {
        request.user = user;
        return;
      }
    }
    return reply.code(401).send({ error: "Unauthorized", message: "Log in first" });
  });
});

/** preHandler for admin-only routes — [Authorize(Roles = "admin")]. */
export async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.user?.role !== "admin") {
    return reply.code(403).send({ error: "Forbidden", message: "Only an admin can do this" });
  }
}
