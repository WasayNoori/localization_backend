import { listUsers } from '$lib/api/auth';
import { loadOrError } from '$lib/api/load-error';

// Admin only — the backend answers 403 for anyone else (shown as the error page).
export async function load() {
	return { users: await loadOrError(listUsers()) };
}
