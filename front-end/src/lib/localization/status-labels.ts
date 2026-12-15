// The exact status vocabulary used across the console (see CLAUDE.md,
// UI conventions). One place, so labels never drift between pages.
import type { SegmentStatus } from '../types/localization';

export const SEGMENT_STATUS_LABEL: Record<SegmentStatus, string> = {
	audio_ready: 'Audio ready',
	translated: 'Translated',
	qc_failed: 'QC failed',
	not_translated: 'Not translated'
};

export type LessonStage = 'parsed' | 'unparsed' | 'noscript';

export function lessonStage(lesson: { parsedAt: string | null; hasScript: boolean }): LessonStage {
	if (lesson.parsedAt) return 'parsed';
	return lesson.hasScript ? 'unparsed' : 'noscript';
}

export function lessonStageLabel(stage: LessonStage, segmentCount: number): string {
	if (stage === 'parsed') return `Parsed · ${segmentCount} segments`;
	if (stage === 'unparsed') return 'Script loaded · not parsed';
	return 'No script';
}
