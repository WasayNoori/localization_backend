import { getDashboard } from '$lib/api/dashboard';
import { loadOrError } from '$lib/api/load-error';

// Home: jobs across courses, what needs attention, every course at a glance.
export async function load() {
	return { dashboard: await loadOrError(getDashboard()) };
}
