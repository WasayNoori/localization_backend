import type { FastifyRequest } from "fastify";
import type { Database } from "../../db/client.js";
import type { AuthUser, IRequestAuthenticator } from "../../interfaces/IRequestAuthenticator.js";
import { sessionUser } from "./localUsers.js";
import { readSessionToken } from "./sessionCookie.js";

/** A request from the browser app: the session cookie set by POST /auth/login. */
export class SessionCookieAuthenticator implements IRequestAuthenticator {
  constructor(private readonly db: Database) {}

  async authenticate(request: FastifyRequest): Promise<AuthUser | null> {
    const token = readSessionToken(request);
    return token ? sessionUser(this.db, token) : null;
  }
}
