// Client-rendered app: every page loads from the backend through the
// browser (/api), which a server render couldn't reach. Built as static
// files (adapter-static, fallback index.html) that the backend serves at /.
import { error, redirect } from '@sveltejs/kit';
import { ApiError } from '$lib/api/api-client';
import { getMe } from '$lib/api/auth';
import type { AuthUser } from '$lib/types/auth';

export const ssr = false;

/** Who is logged in; not logged in → the login page (which itself needs no user). */
export async function load({ url }): Promise<{ user: AuthUser | null }> {
	if (url.pathname === '/login') return { user: null };
	try {
		return { user: await getMe() };
	} catch (err) {
		if (err instanceof ApiError && err.status === 401) redirect(307, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
		if (err instanceof ApiError) error(err.status, err.message);
		error(502, err instanceof Error ? `Backend unreachable: ${err.message}` : 'Backend unreachable');
	}
}
