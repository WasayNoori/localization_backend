import type { FastifyRequest } from "fastify";

/** Who a request is from, as routes see it (request.user) — the same shape whatever authenticated it. */
export interface AuthUser {
  id: string;
  username: string;
  /** admin: manages logins. user: everything else. */
  role: "admin" | "user";
}

/**
 * One way a request can prove who it's from (API key header, session cookie,
 * later an Entra ID token). The auth plugin tries each in `app.authenticators`
 * in order; the first non-null wins. Return null — don't throw — when the
 * request doesn't carry this kind of credential or it's invalid.
 */
export interface IRequestAuthenticator {
  authenticate(request: FastifyRequest): Promise<AuthUser | null>;
}
