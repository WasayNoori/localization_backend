// Monday outline module API client — thin wrapper, no logic beyond the HTTP call.
import { apiJson, seg } from '$lib/api/api-client';
import type { MondayOutlineImportResult } from './types';

/** Imports the course's sections and lessons from its Monday board; `dryRun` previews without saving. */
export function importOutlineFromMonday(courseId: string, options: { dryRun: boolean }): Promise<MondayOutlineImportResult> {
	return apiJson<MondayOutlineImportResult>(`/courses/${seg(courseId)}/import/monday${options.dryRun ? '?dryRun=true' : ''}`, {
		method: 'POST'
	});
}
