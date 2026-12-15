import { listCourses } from '$lib/api/courses';
import { loadOrError } from '$lib/api/load-error';

// Scripts-only mode needs the course list to pick from.
export async function load() {
	return { courses: await loadOrError(listCourses()) };
}
