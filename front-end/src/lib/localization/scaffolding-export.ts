// Builds the downloadable scaffolding JSON for one course in one language:
// course name and description, then sections in order with their lessons' names and
// descriptions. Same shape as the course import (sections → lessons), so it
// reads like the source it came from. Pure — no API call; the course page
// already has every language loaded.
import type { CourseStructure, CourseStructureLesson } from '../types/catalog';

export interface ScaffoldingExportLesson {
	id: string;
	/** null = not translated yet in this language. */
	lessonName: string | null;
	/** null = not translated yet, or the English lesson has no description. */
	description: string | null;
}

export interface ScaffoldingExport {
	courseId: string;
	language: string;
	exportedAt: string;
	courseName: string | null;
	/** null = not translated yet, or the English course has no description. */
	courseDescription: string | null;
	sections: { sectionIndex: number; title: string | null; lessons: ScaffoldingExportLesson[] }[];
	/** Course members not placed in a section; omitted when empty. */
	unsectionedLessons?: ScaffoldingExportLesson[];
	/** Items with no translation in this language (exported as null). 0 for English. */
	untranslated: number;
}

export function buildScaffoldingExport(course: CourseStructure, language: string, now = new Date()): ScaffoldingExport {
	const english = language === 'en';
	let untranslated = 0;
	const pick = <T>(value: T | undefined, englishValue: T): T | null => {
		if (english) return englishValue;
		if (value === undefined) untranslated++;
		return value ?? null;
	};
	const inLang = <T extends { language: string }>(list: T[]) => list.find((t) => t.language === language);
	const lesson = (l: CourseStructureLesson): ScaffoldingExportLesson => {
		const t = inLang(l.translations);
		return {
			id: l.id,
			lessonName: pick(t?.lessonName, l.lessonName),
			description: l.description ? pick(t ? (t.description ?? undefined) : undefined, l.description) : null
		};
	};

	const result: ScaffoldingExport = {
		courseId: course.id,
		language,
		exportedAt: now.toISOString(),
		courseName: pick(inLang(course.translations)?.courseName, course.courseName),
		courseDescription: course.description
			? pick(inLang(course.translations) ? (inLang(course.translations)!.description ?? undefined) : undefined, course.description)
			: null,
		sections: course.sections.map((s) => ({
			sectionIndex: s.sectionIndex,
			title: pick(inLang(s.translations)?.title, s.title),
			lessons: s.lessons.map(lesson)
		})),
		untranslated: 0
	};
	if (course.unsectionedLessons.length) result.unsectionedLessons = course.unsectionedLessons.map(lesson);
	result.untranslated = untranslated;
	return result;
}

/** Saves the export as `<courseId>-scaffolding-<lang>.json` via a temporary download link. */
export function downloadScaffoldingExport(data: ScaffoldingExport): void {
	const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = `${data.courseId}-scaffolding-${data.language}.json`;
	link.click();
	URL.revokeObjectURL(url);
}

/**
 * Whether the outline is fully translated in one language: items with no
 * translation, and items translated before the English last changed. Both
 * 0 = ready to send. English is always ready.
 */
export function outlineReadiness(course: CourseStructure, language: string): { untranslated: number; stale: number } {
	if (language === 'en') return { untranslated: 0, stale: 0 };
	let untranslated = 0;
	let stale = 0;
	const count = (t: { stale: boolean } | undefined, needsDescription = false, description?: string | null) => {
		if (!t || (needsDescription && !description)) untranslated++;
		else if (t.stale) stale++;
	};
	const ct = course.translations.find((t) => t.language === language);
	count(ct);
	if (course.description) count(ct, true, ct?.description);
	for (const s of course.sections) count(s.translations.find((t) => t.language === language));
	for (const l of [...course.sections.flatMap((s) => s.lessons), ...course.unsectionedLessons]) {
		const t = l.translations.find((x) => x.language === language);
		count(t);
		if (l.description) count(t, true, t?.description);
	}
	return { untranslated, stale };
}
