import { getCourse } from '$lib/api/courses';
import { listCourseJobs } from '$lib/api/jobs';
import { loadOrError } from '$lib/api/load-error';
import { listVoiceSettings } from '$lib/api/voice-settings';
import type { LanguageVoiceSettings } from '$lib/types/voice-settings';

export async function load({ params }) {
	const [course, jobs, voices] = await Promise.all([
		loadOrError(getCourse(params.courseId)),
		// The pipeline steps read these; the page still works without them.
		listCourseJobs(params.courseId).catch(() => []),
		listVoiceSettings().catch((): LanguageVoiceSettings[] | null => null)
	]);
	return { course, jobs, voices };
}
