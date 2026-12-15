// src/modules/local-auth/index.ts
// Interim username/password logins until Entra ID (Azure AD) — detachable
// (see README.md). Plugged in with one line in app.ts:
// `await app.register(localAuthModule)`. Routes only ever see request.user,
// so replacing this module with an Entra ID authenticator changes nothing else.
import type { FastifyInstance } from "fastify";
import { localAuthRoutes } from "./localAuth.route.js";
import { SessionCookieAuthenticator } from "./SessionCookieAuthenticator.js";

export async function localAuthModule(app: FastifyInstance): Promise<void> {
  // Browser requests authenticate with the session cookie (the API key stays first, for scripts).
  app.authenticators.push(new SessionCookieAuthenticator(app.db));
  await app.register(localAuthRoutes(app.db));
}
