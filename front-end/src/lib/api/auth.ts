// Logins (backend local-auth module, interim until Entra ID). The session is an
// HttpOnly cookie the browser sends by itself — nothing is stored here.
import { apiFetch, apiJson, seg } from './api-client';
import type { AuthUser, IssuedPassword, LocalUser } from '../types/auth';

export async function login(username: string, password: string): Promise<AuthUser> {
	const { user } = await apiJson<{ user: AuthUser }>('/auth/login', { method: 'POST', json: { username, password } });
	return user;
}

export async function logout(): Promise<void> {
	await apiFetch('/auth/logout', { method: 'POST' });
}

export function getMe(): Promise<AuthUser> {
	return apiJson<AuthUser>('/auth/me');
}

/** Admin only. */
export function listUsers(): Promise<LocalUser[]> {
	return apiJson<LocalUser[]>('/users');
}

/** Admin only. Empty password = generated. The password comes back this once. */
export async function createUser(username: string, password?: string): Promise<IssuedPassword> {
	const r = await apiJson<{ user: LocalUser; password: string }>('/users', {
		method: 'POST',
		json: password ? { username, password } : { username }
	});
	return { username: r.user.username, password: r.password };
}

/** Admin only. Ends the user's sessions. */
export function resetPassword(userId: string): Promise<IssuedPassword> {
	return apiJson<IssuedPassword>(`/users/${seg(userId)}/reset-password`, { method: 'POST', json: {} });
}

/** Admin only. */
export async function deleteUser(userId: string): Promise<void> {
	const response = await apiFetch(`/users/${seg(userId)}`, { method: 'DELETE' });
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new Error(body?.message ?? `Request failed with status ${response.status}`);
	}
}
