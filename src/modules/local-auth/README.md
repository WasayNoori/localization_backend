# Local-auth module (interim)

Username/password logins for a handful of people until IT sets up Entra ID
(Azure AD). Two roles: `admin` (manages logins) and `user` (everything else).

- **Plugged in:** one line in `src/app.ts` — `await app.register(localAuthModule)`.
- **What it adds:** a `SessionCookieAuthenticator` in `app.authenticators`;
  `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, and admin-only
  `GET/POST /users`, `POST /users/:id/reset-password`, `DELETE /users/:id`.
- **Tables:** `app_users`, `app_sessions` (migration `0019_local_auth`).
- **First admin:** `npm run users:create -- <username> --admin` prints the password.

## Swapping in Entra ID later
1. Write an `IRequestAuthenticator` that validates the Entra ID token and maps
   it to `AuthUser` (`role` from an app role or group).
2. Register it instead of this module in `app.ts`; delete this folder and
   `src/scripts/create-user.ts`; drop `app_sessions` and `app_users`.
3. Frontend: replace `front-end/src/routes/login/` and `front-end/src/lib/api/auth.ts`.

Core (`plugins/auth.ts`, `requireAdmin`, `request.user`) and every other
route stay as they are.
