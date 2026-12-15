// What a lesson-level "Request translation" does, in terms of existing
// backend calls. Runs languages one after another (the backend is sync per
// lesson); never hides a partial failure — every per-segment error and
// stale-audio count is returned for the UI to show.
import { generateLessonLocalization, translateLesson } from '../api/lessons';
import type { SegmentError } from '../types/localization';
import type { Notice } from '../types/notice';

export type LessonRequestAction =
	/** Re-translate every segment. Text only. */
	| 'translate'
	/** Generate audio for segments without it (translating untranslated ones first). */
	| 'generate-missing'
	/** Re-translate every segment, then regenerate all audio. Destructive. */
	| 'redo-all'
	/** Regenerate every clip from the current text (no translating). Destructive; the only redo for English. */
	| 'regenerate-audio';

/** Actions that translate — never offered for English (the source). */
export const TRANSLATING_ACTIONS: readonly LessonRequestAction[] = ['translate', 'redo-all'];

export interface LessonRequestOutcome {
	language: string;
	translated: number;
	audioGenerated: number;
	audioStale: number;
	/** Clips redone because the language's voice changed in Settings. */
	voiceChanged: number;
	errors: SegmentError[];
	/** The whole call failed (e.g. 4xx/5xx) rather than individual segments. */
	failure: string | null;
	/** The lesson name/description translation failed (segments may still have succeeded). */
	titlesError: string | null;
	/** Claude flagged the lesson name/description translated in this run. */
	titlesFlagged: boolean;
}

export async function runLessonRequest(
	lessonId: string,
	languages: string[],
	action: LessonRequestAction
): Promise<LessonRequestOutcome[]> {
	const outcomes: LessonRequestOutcome[] = [];
	for (const language of languages) {
		const outcome: LessonRequestOutcome = {
			language,
			translated: 0,
			audioGenerated: 0,
			audioStale: 0,
			voiceChanged: 0,
			errors: [],
			failure: null,
			titlesError: null,
			titlesFlagged: false
		};
		try {
			// English is the source — nothing to translate, audio only.
			if (language !== 'en' && TRANSLATING_ACTIONS.includes(action)) {
				const t = await translateLesson(lessonId, language);
				outcome.translated = t.translated.length;
				outcome.audioStale = t.audioStale.length;
				outcome.errors.push(...t.errors);
				outcome.titlesError = t.titles.error;
				outcome.titlesFlagged = t.titles.flagged;
			}
			if (action !== 'translate') {
				const g = await generateLessonLocalization(lessonId, language, { force: action !== 'generate-missing' });
				outcome.audioGenerated = g.succeeded.length;
				outcome.voiceChanged = g.voiceChanged ?? 0;
				outcome.audioStale = 0;
				outcome.errors.push(...g.errors);
			}
		} catch (err) {
			outcome.failure = err instanceof Error ? err.message : String(err);
		}
		outcomes.push(outcome);
	}
	return outcomes;
}

/** Turns outcomes into a notice. Any error anywhere makes it partial (or error if nothing succeeded). */
export function describeOutcomes(
	outcomes: LessonRequestOutcome[],
	labelFor: (code: string) => string,
	segmentNumber: (segmentId: string) => string
): Notice {
	const lines: string[] = [];
	const errors: string[] = [];
	let anySuccess = false;

	for (const o of outcomes) {
		const label = labelFor(o.language);
		if (o.failure) {
			errors.push(`${label}: ${o.failure}`);
			continue;
		}
		const parts: string[] = [];
		if (o.translated) parts.push(`${o.translated} translated`);
		if (o.audioGenerated) parts.push(`${o.audioGenerated} clips generated`);
		if (o.voiceChanged) parts.push(`${o.voiceChanged} redone with the new voice`);
		if (o.audioStale) parts.push(`${o.audioStale} clips now out of date — regenerate audio`);
		if (o.titlesFlagged) parts.push('lesson name/description flagged by Claude — check it');
		if (parts.length === 0 && o.errors.length === 0) parts.push('nothing to do');
		if (o.translated || o.audioGenerated || parts[0] === 'nothing to do') anySuccess = true;
		lines.push(`${label}: ${parts.join(', ')}`);
		for (const e of o.errors) errors.push(`${label} · segment ${segmentNumber(e.segmentId)}: ${e.error}`);
		if (o.titlesError) errors.push(`${label} · lesson name/description: ${o.titlesError}`);
	}

	const kind: Notice['kind'] = errors.length === 0 ? 'success' : anySuccess ? 'partial' : 'error';
	const title = kind === 'success' ? 'Done' : kind === 'partial' ? 'Finished with errors' : 'Request failed';
	return { kind, title, lines, errors };
}
