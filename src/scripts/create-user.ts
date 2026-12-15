// src/scripts/create-user.ts
//
// Creates a login (local-auth module) and prints its password once:
//
//   npm run users:create -- wasay --admin
//   npm run users:create -- jane
//   npm run users:create -- wasay --reset         (new password; ends sessions)
//   npm run users:create -- jane --delete         (any login, admins too)
//
// The only way to create or remove an admin — the API manages 'user' logins only.

import { eq } from "drizzle-orm";
import { createDbClient } from "../db/client.js";
import { appUsers } from "../db/schema.js";
import { createUser, normalizeUsername, resetPassword } from "../modules/local-auth/localUsers.js";
import { buildSecretsProvider } from "../plugins/secrets-provider.js";
import { parseArgs, runMain } from "./cli-args.js";

runMain(async () => {
  const { positional, flag } = parseArgs();
  const [name] = positional;
  if (!name) {
    console.error("Usage: npm run users:create -- <username> [--admin] [--reset] [--delete]");
    return 1;
  }
  const db = createDbClient(await buildSecretsProvider().getSecret("database-url"));
  const username = normalizeUsername(name);

  if (flag("reset") || flag("delete")) {
    const [user] = await db.select({ id: appUsers.id }).from(appUsers).where(eq(appUsers.username, username)).limit(1);
    if (!user) {
      console.error(`No user "${username}"`);
      return 1;
    }
    if (flag("delete")) {
      await db.delete(appUsers).where(eq(appUsers.id, user.id));
      console.log(`Deleted "${username}"`);
      return 0;
    }
    const { password } = await resetPassword(db, user.id);
    console.log(`New password for "${username}": ${password}`);
    return 0;
  }

  const { user, password } = await createUser(db, { username, role: flag("admin") ? "admin" : "user" });
  console.log(`Created ${user.role} "${user.username}" — password: ${password}`);
  console.log("Shown once. Store it in your password manager.");
  return 0;
});
