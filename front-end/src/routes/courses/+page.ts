import { listCourses } from '$lib/api/courses';
import { loadOrError } from '$lib/api/load-error';

export async function load() {
	return { courses: await loadOrError(listCourses()) };
}
