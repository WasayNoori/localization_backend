// Monday outline module (detachable — see README.md). Mirrors the backend's src/modules/monday-outline.
import type { ImportCourseResult } from '$lib/types/catalog';

/** What was read from Monday and how its item names became lesson ids. */
export interface MondayOutlineReport {
	board: string;
	sections: number;
	lessons: number;
	idChanges: { monday: string; lessonId: string; reason: 'existing lesson' | 'course id prefix' }[];
	idsNotMatchingCourse: string[];
	skippedGroups: string[];
	skippedItems: { name: string; reason: string }[];
}

/** POST /courses/:courseId/import/monday — the structure import result plus the Monday report. */
export interface MondayOutlineImportResult extends ImportCourseResult {
	monday: MondayOutlineReport;
}
