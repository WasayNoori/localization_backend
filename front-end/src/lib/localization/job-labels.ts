// Wording for processing jobs shown outside the course jobs panel (Home page,
// course pipeline). Display only.
import type { JobProgress } from '../types/jobs';

/** Split, Translate, Audio, Segments.txt, Script.txt, Quiz… */
export function jobStepLabel(type: string, progress: JobProgress): string {
	if (type === 'parse') return 'Split';
	if (type === 'translate') return 'Translate';
	if (type === 'generate') {
		if (progress.options?.segmentsOnly === 'true') return 'Segment lists';
		if (progress.options?.scriptOnly === 'true') return 'Full scripts';
		return 'Audio';
	}
	if (type === 'quiz') return 'Quiz';
	return type;
}

/** Lessons handled so far (succeeded + failed + skipped). */
export function jobDone(p: JobProgress): number {
	return p.succeeded.length + p.failed.length + (p.skipped?.length ?? 0);
}

/** "3/12 lessons · translating scripts · 1 failed" */
export function jobDetail(p: JobProgress): string {
	const parts = [`${jobDone(p)}/${p.total} lessons`];
	if (p.phase) parts.push(p.phase);
	if (p.failed.length) parts.push(`${p.failed.length} failed`);
	return parts.join(' · ');
}

/** "45s", "4m 12s", "2h 05m" */
export function elapsed(fromIso: string, now: number): string {
	const s = Math.max(0, Math.floor((now - new Date(fromIso).getTime()) / 1000));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
	return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
