// The exact status vocabulary used across the console (see CLAUDE.md,
// UI conventions). One place, so labels never drift between pages.
import type { SplitStatus } from '../types/catalog';
import type { SegmentStatus } from '../types/localization';

export const SEGMENT_STATUS_LABEL: Record<SegmentStatus, string> = {
	audio_ready: 'Audio ready',
	translated: 'Translated',
	qc_failed: 'QC failed',
	not_translated: 'Not translated'
};

/** Lesson split status → label. "stale" keeps its segments, so it reads as split plus a warning badge. */
export function lessonStageLabel(status: SplitStatus, segmentCount: number): string {
	if (status === 'split' || status === 'stale') return `Split · ${segmentCount} segments`;
	if (status === 'not-split') return 'Script loaded · not split';
	return 'No script';
}

export const STALE_SPLIT_LABEL = 'Script changed after split';
