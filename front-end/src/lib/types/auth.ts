// Mirrors the backend local-auth module (src/modules/local-auth, repo root) (GET /auth/me, /users).

export type Role = 'admin' | 'user';

export interface AuthUser {
	id: string;
	username: string;
	role: Role;
}

export interface LocalUser extends AuthUser {
	createdAt: string;
	passwordChangedAt: string;
}

/** A password shown exactly once (create / reset). */
export interface IssuedPassword {
	username: string;
	password: string;
}
