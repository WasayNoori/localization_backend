// src/modules/local-auth/loginThrottle.ts — in-memory lockout after repeated wrong passwords.
// Per username, per process (one App Service instance; a restart clears it).

const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

const failures = new Map<string, { count: number; lockedUntil: number }>();

/** Seconds until the username may try again; 0 = not locked. */
export function lockedFor(username: string): number {
  const f = failures.get(username.trim().toLowerCase());
  if (!f || f.lockedUntil <= Date.now()) return 0;
  return Math.ceil((f.lockedUntil - Date.now()) / 1000);
}

export function recordFailure(username: string): void {
  const key = username.trim().toLowerCase();
  const f = failures.get(key);
  const count = f && f.lockedUntil <= Date.now() && f.count >= MAX_FAILURES ? 1 : (f?.count ?? 0) + 1;
  failures.set(key, { count, lockedUntil: count >= MAX_FAILURES ? Date.now() + LOCK_MS : 0 });
}

export function recordSuccess(username: string): void {
  failures.delete(username.trim().toLowerCase());
}
