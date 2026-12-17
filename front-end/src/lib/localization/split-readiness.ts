// Wording for lesson split readiness: why translation is blocked, and what a
// re-split deletes. Translation needs every lesson split (backend rule).
import type { CourseReadiness, ResplitLoss } from '../types/catalog';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Why course translation can't start yet; null when every lesson is split. */
export function translateBlockedReason(r: CourseReadiness): string | null {
	if (r.split === r.total) return null;
	const parts: string[] = [];
	const toSplit = r.notSplit + r.stale;
	if (toSplit) {
		const detail = [r.notSplit && `${r.notSplit} not split`, r.stale && `${r.stale} with a changed script`].filter(Boolean).join(', ');
		parts.push(`Split ${plural(toSplit, 'lesson')} first (${detail})`);
	}
	if (r.noScript) parts.push(`${plural(r.noScript, 'lesson has', 'lessons have')} no script — upload ${r.noScript === 1 ? 'it' : 'them'} first`);
	return parts.join('. ');
}

/** "12 segments, 20 translations (FR 10, ES 10) and 5 audio clips" — what a re-split deletes. */
export function describeLoss(loss: ResplitLoss): string {
	const languages = Object.entries(loss.translations).sort(([a], [b]) => a.localeCompare(b));
	const translations = languages.reduce((n, [, c]) => n + c, 0);
	const perLanguage = languages.map(([code, n]) => `${code.toUpperCase()} ${n}`).join(', ');
	return [
		plural(loss.segments, 'segment'),
		`${plural(translations, 'translation')}${translations ? ` (${perLanguage})` : ''}`,
		plural(loss.activeClips, 'audio clip')
	].join(', ').replace(/, ([^,]*)$/, ' and $1');
}
