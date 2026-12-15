import { getCourse } from '$lib/api/courses';
import { loadOrError } from '$lib/api/load-error';

export async function load({ params }) {
	return { course: await loadOrError(getCourse(params.courseId)) };
}
