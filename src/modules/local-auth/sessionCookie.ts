// src/modules/local-auth/sessionCookie.ts — the session cookie, read and written by hand (one cookie; no plugin needed).
import type { FastifyReply, FastifyRequest } from "fastify";

export const SESSION_COOKIE = "loc_session";

export function readSessionToken(request: FastifyRequest): string | null {
  const header = request.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === SESSION_COOKIE) return decodeURIComponent(part.slice(eq + 1).trim()) || null;
  }
  return null;
}

/**
 * HttpOnly (page scripts can't read it), Secure (browsers allow it on
 * http://localhost too), SameSite=Lax (not sent on cross-site POSTs — the CSRF
 * guard; frontend and API share one origin).
 */
export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date): void {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  reply.header("set-cookie", `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`);
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header("set-cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}
