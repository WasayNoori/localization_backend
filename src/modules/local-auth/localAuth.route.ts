// src/modules/local-auth/localAuth.route.ts
import type { FastifyInstance, FastifyReply } from "fastify";
import type { Database } from "../../db/client.js";
import { requireAdmin } from "../../plugins/auth.js";
import { defaultEmptyBody } from "../../routes/default-empty-body.js";
import { createUser, deleteUser, LocalAuthError, listUsers, login, logout, resetPassword } from "./localUsers.js";
import { lockedFor, recordFailure, recordSuccess } from "./loginThrottle.js";
import { clearSessionCookie, readSessionToken, setSessionCookie } from "./sessionCookie.js";

const userIdParams = { type: "object", required: ["userId"], properties: { userId: { type: "string", format: "uuid" } } } as const;

function sendAuthError(reply: FastifyReply, err: unknown) {
  if (err instanceof LocalAuthError) {
    const error = { 400: "BadRequest", 403: "Forbidden", 404: "NotFound", 409: "Conflict" }[err.statusCode];
    return reply.code(err.statusCode).send({ error, message: err.message });
  }
  throw err;
}

export function localAuthRoutes(db: Database) {
  return async function (app: FastifyInstance) {
    app.post(
      "/auth/login",
      {
        config: { public: true },
        schema: {
          description:
            "Local-auth module — logs in with username + password and sets the HttpOnly session cookie " +
            "(7 days). 200 { user }. 401 wrong username or password (same message for both); 429 after 5 wrong " +
            "passwords for that username — locked 15 minutes.",
          tags: ["auth"],
          body: {
            type: "object",
            required: ["username", "password"],
            additionalProperties: false,
            properties: { username: { type: "string", maxLength: 100 }, password: { type: "string", maxLength: 200 } },
          },
        },
      },
      async (request, reply) => {
        const { username, password } = request.body as { username: string; password: string };
        const wait = lockedFor(username);
        if (wait) {
          return reply.code(429).send({ error: "TooManyRequests", message: `Too many wrong passwords — try again in ${Math.ceil(wait / 60)} minute(s)` });
        }
        const result = await login(db, username, password);
        if (!result) {
          recordFailure(username);
          return reply.code(401).send({ error: "Unauthorized", message: "Wrong username or password" });
        }
        recordSuccess(username);
        setSessionCookie(reply, result.token, result.expiresAt);
        return reply.send({ user: result.user });
      }
    );

    app.post(
      "/auth/logout",
      {
        config: { public: true },
        schema: { description: "Local-auth module — ends the session (if any) and clears the cookie. Always 204.", tags: ["auth"] },
      },
      async (request, reply) => {
        const token = readSessionToken(request);
        if (token) await logout(db, token);
        clearSessionCookie(reply);
        return reply.code(204).send();
      }
    );

    app.get(
      "/auth/me",
      {
        schema: {
          description: "Who is logged in: { id, username, role } (role 'admin' | 'user'). 401 when not logged in.",
          tags: ["auth"],
          security: [{ apiKey: [] }],
        },
      },
      async (request) => request.user
    );

    app.get(
      "/users",
      {
        preHandler: requireAdmin,
        schema: { description: "Admin only — every login: id, username, role, createdAt, passwordChangedAt.", tags: ["auth"], security: [{ apiKey: [] }] },
      },
      async () => listUsers(db)
    );

    app.post(
      "/users",
      {
        preHandler: requireAdmin,
        schema: {
          description:
            "Admin only — creates a login (role 'user'; admins are created with the CLI, npm run users:create). " +
            "password optional (min 10) — omitted = a generated one. 201 { user, password }: the password is " +
            "returned this once and never again. 400 bad username/password, 409 username taken.",
          tags: ["auth"],
          security: [{ apiKey: [] }],
          body: {
            type: "object",
            required: ["username"],
            additionalProperties: false,
            properties: { username: { type: "string" }, password: { type: "string", maxLength: 200 } },
          },
        },
      },
      async (request, reply) => {
        const { username, password } = request.body as { username: string; password?: string };
        try {
          return reply.code(201).send(await createUser(db, { username, password }));
        } catch (err) {
          return sendAuthError(reply, err);
        }
      }
    );

    app.post(
      "/users/:userId/reset-password",
      {
        preHandler: requireAdmin,
        schema: {
          description:
            "Admin only — sets a new password (given, min 10, or generated) and ends the user's sessions. " +
            "200 { username, password } — shown this once. 404 unknown user.",
          tags: ["auth"],
          security: [{ apiKey: [] }],
          params: userIdParams,
          body: { type: "object", additionalProperties: false, properties: { password: { type: "string", maxLength: 200 } } },
        },
        preValidation: defaultEmptyBody,
      },
      async (request, reply) => {
        const { userId } = request.params as { userId: string };
        const { password } = request.body as { password?: string };
        try {
          return reply.send(await resetPassword(db, userId, password));
        } catch (err) {
          return sendAuthError(reply, err);
        }
      }
    );

    app.delete(
      "/users/:userId",
      {
        preHandler: requireAdmin,
        schema: {
          description: "Admin only — removes a login and ends its sessions. 204. 403 for admin logins (use the CLI), 404 unknown user.",
          tags: ["auth"],
          security: [{ apiKey: [] }],
          params: userIdParams,
        },
      },
      async (request, reply) => {
        const { userId } = request.params as { userId: string };
        try {
          await deleteUser(db, userId);
          return reply.code(204).send();
        } catch (err) {
          return sendAuthError(reply, err);
        }
      }
    );
  };
}
