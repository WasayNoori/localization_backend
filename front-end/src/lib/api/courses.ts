// One API client module per backend resource — thin wrapper, typed
// request/response, no logic beyond the HTTP call itself.
import { apiJson, seg } from './api-client';
import type {
	CorrectScaffoldingResult,
	CourseCharacterCounts,
	CourseDetails,
	CourseDetailsInput,
	NewCourseInput,
	CourseListItem,
	CourseScriptInput,
	CourseStructure,
	ImportCourseInput,
	ImportCourseResult,
	ScaffoldingCorrections,
	ScaffoldingMode,
	TranslateScaffoldingResult,
	UpdateCourseScriptsResult
} from '../types/catalog';

export function listCourses(): Promise<CourseListItem[]> {
	return apiJson<CourseListItem[]>('/courses');
}

export function getCourse(courseId: string): Promise<CourseStructure> {
	return apiJson<CourseStructure>(`/courses/${seg(courseId)}`);
}

/** Creates a course with its details only — sections and lessons come through importCourse. */
export function createCourse(input: NewCourseInput): Promise<CourseDetails> {
	return apiJson<CourseDetails>('/courses', { method: 'POST', json: input });
}

/** Edits a course's details; omitted fields are unchanged. The id can't change. */
export function updateCourseDetails(courseId: string, input: CourseDetailsInput): Promise<CourseDetails> {
	return apiJson<CourseDetails>(`/courses/${seg(courseId)}`, { method: 'PATCH', json: input });
}

/** Full-structure upsert. `dryRun` previews: same result, nothing saved. */
export function importCourse(input: ImportCourseInput, options: { dryRun?: boolean } = {}): Promise<ImportCourseResult> {
	return apiJson<ImportCourseResult>(`/courses/import${options.dryRun ? '?dryRun=true' : ''}`, {
		method: 'POST',
		json: input
	});
}

/** Scripts only, for lessons already in the course. Never touches structure. */
export function updateCourseScripts(
	courseId: string,
	scripts: CourseScriptInput[],
	options: { dryRun?: boolean } = {}
): Promise<UpdateCourseScriptsResult> {
	return apiJson<UpdateCourseScriptsResult>(
		`/courses/${seg(courseId)}/scripts${options.dryRun ? '?dryRun=true' : ''}`,
		{ method: 'PUT', json: { scripts } }
	);
}

/**
 * Scaffolding command: course name, section titles and lesson names/descriptions
 * for one language — DeepL translates, Claude flags clearly wrong items.
 * `missing` (default) = never-translated or English-changed items; `all` = everything.
 */
export function translateCourseScaffolding(
	courseId: string,
	language: string,
	mode: ScaffoldingMode = 'missing'
): Promise<TranslateScaffoldingResult> {
	return apiJson<TranslateScaffoldingResult>(
		`/courses/${seg(courseId)}/scaffolding/translations/${seg(language)}`,
		{ method: 'POST', json: { mode } }
	);
}

/** Hand corrections to scaffolding in one language. Stored as typed; kept by "Re-translate all". */
export function correctCourseScaffolding(
	courseId: string,
	language: string,
	corrections: ScaffoldingCorrections
): Promise<CorrectScaffoldingResult> {
	return apiJson<CorrectScaffoldingResult>(
		`/courses/${seg(courseId)}/scaffolding/translations/${seg(language)}`,
		{ method: 'PUT', json: corrections }
	);
}

/** Character counts for cost/time estimates, computed on demand by the backend. */
export function getCourseCharacterCounts(courseId: string, languages: string[]): Promise<CourseCharacterCounts> {
	return apiJson<CourseCharacterCounts>(`/courses/${seg(courseId)}/characters?languages=${languages.map(seg).join(',')}`);
}

/** Stores the outline workbook in the course's Box folder (<LANG>/<courseId> Outline <LANG>.xlsx); replaces it as a new version. */
export async function saveOutlineToBox(courseId: string, language: string, workbook: Blob): Promise<{ fileId: string; path: string; unchanged: boolean }> {
	return apiJson(`/courses/${seg(courseId)}/outputs/outline/${seg(language)}`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
		body: workbook
	});
}
