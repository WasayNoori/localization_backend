import { getCourse } from '$lib/api/courses';
import { getLessonLocalization } from '$lib/api/lessons';
import { getLessonTerms, listTerms } from '$lib/api/terms';
import { loadOrError } from '$lib/api/load-error';
import { DEFAULT_LANGUAGE, findAudioLanguage } from '$lib/config/languages';

// Selected language lives in the URL (?lang=fr) so links and reloads keep it. ?lang=en = the English (audio-only) tab.
export async function load({ params, url }) {
	const language = findAudioLanguage(url.searchParams.get('lang'))?.code ?? DEFAULT_LANGUAGE;
	const [localization, course, termDecisions, terms] = await Promise.all([
		loadOrError(getLessonLocalization(params.lessonId, language)),
		loadOrError(getCourse(params.courseId)),
		// Ambiguous terms are extra information — the page still works without them.
		getLessonTerms(params.lessonId).catch(() => []),
		listTerms().catch(() => [])
	]);

	const section = course.sections.find((s) => s.lessons.some((l) => l.id === params.lessonId));
	const placement = section?.lessons.find((l) => l.id === params.lessonId);

	return {
		language,
		localization,
		course: { id: course.id, courseName: course.courseName, status: course.status },
		section: section ? { index: section.sectionIndex, title: section.title } : null,
		lessonNumber: section && placement?.position ? `${section.sectionIndex}.${placement.position}` : null,
		coverage: placement?.localization ?? [],
		termDecisions,
		terms
	};
}
