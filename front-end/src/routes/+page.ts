import { getDashboard } from '$lib/api/dashboard';
import { loadOrError } from '$lib/api/load-error';

// Home: jobs across courses, what needs attention (the course list is under Courses).
export async function load() {
	return { dashboard: await loadOrError(getDashboard()) };
}
