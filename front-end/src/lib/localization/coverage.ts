// Display helpers for coverage counts from the backend. No business rules —
// the backend decides what "translated" and "audio ready" mean.
import type { LanguageCoverage } from '../types/catalog';

export function coverageFor<T extends LanguageCoverage>(list: T[], language: string): T | undefined {
	return list.find((c) => c.language === language);
}

/** Share of segments with audio ready, 0–100. */
export function audioPercent(list: LanguageCoverage[], language: string, segmentCount: number): number {
	if (segmentCount === 0) return 0;
	const audioReady = coverageFor(list, language)?.audioReady ?? 0;
	return Math.round((audioReady / segmentCount) * 100);
}
