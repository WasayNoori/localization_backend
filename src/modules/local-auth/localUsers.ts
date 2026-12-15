// src/modules/local-auth/localUsers.ts — logins, sessions and user management (DB only).
import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gt, lt } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { appSessions, appUsers } from "../../db/schema.js";
import type { AuthUser } from "../../interfaces/IRequestAuthenticator.js";
import { DUMMY_HASH, generatePassword, hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from "./passwords.js";

/** Sessions last this long from login (no sliding renewal). */
export const SESSION_DAYS = 7;

export class LocalAuthError extends Error {
  constructor(
    public readonly statusCode: 400 | 403 | 404 | 409,
    message: string
  ) {
    super(message);
  }
}

export interface LocalUser {
  id: string;
  username: string;
  role: AuthUser["role"];
  createdAt: Date;
  passwordChangedAt: Date;
}

const USERNAME = /^[a-z0-9][a-z0-9._-]{1,39}$/;
const tokenId = (token: string) => createHash("sha256").update(token).digest("hex");
const toAuthUser = (u: { id: string; username: string; role: string }): AuthUser => ({
  id: u.id,
  username: u.username,
  role: u.role === "admin" ? "admin" : "user",
});

export function normalizeUsername(username: string): string {
  const name = username.trim().toLowerCase();
  if (!USERNAME.test(name)) {
    throw new LocalAuthError(400, "Username: 2–40 characters, letters, digits, '.', '_' or '-', starting with a letter or digit");
  }
  return name;
}

/** Password given by the admin, or a generated one. Returned in plain text exactly once. */
function choosePassword(given: string | undefined): string {
  if (given === undefined || given === "") return generatePassword();
  if (given.length < MIN_PASSWORD_LENGTH) throw new LocalAuthError(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  return given;
}

export async function listUsers(db: Database): Promise<LocalUser[]> {
  const rows = await db
    .select({ id: appUsers.id, username: appUsers.username, role: appUsers.role, createdAt: appUsers.createdAt, passwordChangedAt: appUsers.passwordChangedAt })
    .from(appUsers)
    .orderBy(asc(appUsers.username));
  return rows.map((r) => ({ ...r, role: toAuthUser(r).role }));
}

export async function createUser(
  db: Database,
  input: { username: string; password?: string; role?: AuthUser["role"] }
): Promise<{ user: LocalUser; password: string }> {
  const username = normalizeUsername(input.username);
  const password = choosePassword(input.password);
  const [existing] = await db.select({ id: appUsers.id }).from(appUsers).where(eq(appUsers.username, username)).limit(1);
  if (existing) throw new LocalAuthError(409, `User "${username}" already exists`);
  const [row] = await db
    .insert(appUsers)
    .values({ username, passwordHash: await hashPassword(password), role: input.role ?? "user" })
    .returning();
  return { user: { ...row, role: toAuthUser(row).role }, password };
}

/** New password (given or generated); the user's sessions end. */
export async function resetPassword(db: Database, userId: string, given?: string): Promise<{ username: string; password: string }> {
  const password = choosePassword(given);
  const [row] = await db
    .update(appUsers)
    .set({ passwordHash: await hashPassword(password), passwordChangedAt: new Date() })
    .where(eq(appUsers.id, userId))
    .returning({ username: appUsers.username });
  if (!row) throw new LocalAuthError(404, "No such user");
  await db.delete(appSessions).where(eq(appSessions.userId, userId));
  return { username: row.username, password };
}

/**
 * Removes a login (its sessions go with it, FK cascade). Admins can't be
 * removed through the API — not yourself, not another admin — so the app
 * can't be locked out; use the CLI for that.
 */
export async function deleteUser(db: Database, userId: string): Promise<void> {
  const [row] = await db.select({ role: appUsers.role }).from(appUsers).where(eq(appUsers.id, userId)).limit(1);
  if (!row) throw new LocalAuthError(404, "No such user");
  if (row.role === "admin") throw new LocalAuthError(403, "Admin logins can't be removed here");
  await db.delete(appUsers).where(eq(appUsers.id, userId));
}

/** Checks the password; on success opens a session and returns its token (goes in the cookie, never stored). */
export async function login(db: Database, username: string, password: string): Promise<{ user: AuthUser; token: string; expiresAt: Date } | null> {
  const name = username.trim().toLowerCase();
  const [row] = await db.select().from(appUsers).where(eq(appUsers.username, name)).limit(1);
  // Unknown user still costs one hash, so response time doesn't reveal which usernames exist.
  const ok = await verifyPassword(password, row?.passwordHash ?? DUMMY_HASH);
  if (!row || !ok) return null;

  await db.delete(appSessions).where(lt(appSessions.expiresAt, new Date()));
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.insert(appSessions).values({ id: tokenId(token), userId: row.id, expiresAt });
  return { user: toAuthUser(row), token, expiresAt };
}

export async function logout(db: Database, token: string): Promise<void> {
  await db.delete(appSessions).where(eq(appSessions.id, tokenId(token)));
}

/** The user an unexpired session token belongs to, or null. */
export async function sessionUser(db: Database, token: string): Promise<AuthUser | null> {
  const [row] = await db
    .select({ id: appUsers.id, username: appUsers.username, role: appUsers.role })
    .from(appSessions)
    .innerJoin(appUsers, eq(appUsers.id, appSessions.userId))
    .where(and(eq(appSessions.id, tokenId(token)), gt(appSessions.expiresAt, new Date())))
    .limit(1);
  return row ? toAuthUser(row) : null;
}
