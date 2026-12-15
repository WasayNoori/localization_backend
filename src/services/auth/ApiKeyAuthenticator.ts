import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { AuthUser, IRequestAuthenticator } from "../../interfaces/IRequestAuthenticator.js";

const API_KEY_USER: AuthUser = { id: "api-key", username: "api-key", role: "admin" };

/**
 * The shared `x-api-key` header — for scripts, Postman and Swagger, never the
 * browser app. Acts as admin. Secret "api-key".
 */
export class ApiKeyAuthenticator implements IRequestAuthenticator {
  private readonly expected: Buffer;

  constructor(apiKey: string) {
    this.expected = digest(apiKey);
  }

  async authenticate(request: FastifyRequest): Promise<AuthUser | null> {
    const header = request.headers["x-api-key"];
    if (typeof header !== "string" || !header) return null;
    // Hash both sides so the comparison is constant-time whatever the lengths.
    return timingSafeEqual(digest(header), this.expected) ? API_KEY_USER : null;
  }
}

const digest = (value: string) => createHash("sha256").update(value).digest();
