// Interim exception (see docs/decisions.md at the repo root): until the
// course-level parse job exists, the UI parses a course's never-parsed
// lessons one at a time. Only for lessons with no segments yet — re-parsing
// (which deletes translations and audio) stays a per-lesson, confirmed action.
import { parseLesson } from '../api/lessons';
import type { SplitType } from '../types/catalog';

export interface ParseLessonsOutcome {
	parsed: { lessonId: string; segmentCount: number }[];
	errors: { lessonId: string; error: string }[];
}

export async function parseLessons(
	lessonIds: string[],
	onProgress: (done: number, total: number, current: string) => void,
	type: SplitType = 'segment'
): Promise<ParseLessonsOutcome> {
	const outcome: ParseLessonsOutcome = { parsed: [], errors: [] };
	for (const [i, lessonId] of lessonIds.entries()) {
		onProgress(i, lessonIds.length, lessonId);
		try {
			const r = await parseLesson(lessonId, type);
			outcome.parsed.push({ lessonId, segmentCount: r.segmentCount });
		} catch (err) {
			outcome.errors.push({ lessonId, error: err instanceof Error ? err.message : String(err) });
		}
	}
	onProgress(lessonIds.length, lessonIds.length, '');
	return outcome;
}

/** Lessons that have a script but have never been parsed. */
export function unparsedLessonIds(sections: { lessons: { id: string; hasScript: boolean; parsedAt: string | null }[] }[]): string[] {
	return sections.flatMap((s) => s.lessons.filter((l) => l.hasScript && !l.parsedAt).map((l) => l.id));
}
