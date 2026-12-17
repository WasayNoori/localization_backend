// The seven steps of localizing a course, and where a course stands in them.
// Pure functions over facts the backend already returns (readiness, coverage,
// scaffolding counts, newest job per kind) — shared by the Home page and the
// course page so both say the same thing.
import { SOURCE_LANGUAGE } from '../config/languages';
import type { CourseReadiness, CourseStructure } from '../types/catalog';
import type { JobStatus, ProcessingJob } from '../types/jobs';

export const PIPELINE_STEPS = [
	{ id: 'course', label: 'Course', blurb: 'Create it with its Box folder, then import the structure from monday.com or JSON' },
	{ id: 'scripts', label: 'Scripts', blurb: "Upload each lesson's English script" },
	{ id: 'split', label: 'Split', blurb: 'Cut the scripts into segments (optional typo check)' },
	{ id: 'translate', label: 'Translate', blurb: 'Names, descriptions and segments, per language' },
	{ id: 'audio', label: 'Audio', blurb: 'Confirm the voice, generate the clips into Box' },
	{ id: 'deliverables', label: 'Deliverables', blurb: 'Outline, quiz, lesson folders' },
	{ id: 'audit', label: 'Audit', blurb: 'Check every language is complete in Box' }
] as const;

export type StepId = (typeof PIPELINE_STEPS)[number]['id'];
export type StepState = 'done' | 'current' | 'attention' | 'todo';

export interface LanguageFacts {
	language: string;
	translated: number;
	audioReady: number;
	/** Names/descriptions translated and current, and Claude flags. English: null. */
	scaffolding: { translated: number; flagged: number } | null;
	audit: { ok: boolean; problems: number } | null;
	/** Newest job status per type (translate, generate, quiz…). */
	latestJobs: Record<string, JobStatus>;
}

export interface CourseFacts {
	lessonCount: number;
	segmentCount: number;
	/** Course name + section titles + lessons. */
	scaffoldingTotal: number;
	boxFolderId: string | null;
	mondayBoardId: string | null;
	readiness: CourseReadiness;
	languages: LanguageFacts[];
	/** Languages this course is produced in: English + targets (normally those with a voice in Settings). */
	production: string[];
}

const active = (s: JobStatus | undefined) => s === 'pending' || s === 'running';

export function factsFor(f: CourseFacts, code: string): LanguageFacts {
	return (
		f.languages.find((l) => l.language === code) ?? {
			language: code,
			translated: code === SOURCE_LANGUAGE.code ? f.segmentCount : 0,
			audioReady: 0,
			scaffolding: code === SOURCE_LANGUAGE.code ? null : { translated: 0, flagged: 0 },
			audit: null,
			latestJobs: {}
		}
	);
}

const targetsOf = (f: CourseFacts) => f.production.filter((c) => c !== SOURCE_LANGUAGE.code);

/** Segments and names/descriptions all translated (English: always). */
export function isTranslated(f: CourseFacts, code: string): boolean {
	if (code === SOURCE_LANGUAGE.code) return true;
	const l = factsFor(f, code);
	return f.segmentCount > 0 && l.translated >= f.segmentCount && (l.scaffolding?.translated ?? 0) >= f.scaffoldingTotal;
}

export function isVoiced(f: CourseFacts, code: string): boolean {
	return f.segmentCount > 0 && factsFor(f, code).audioReady >= f.segmentCount;
}

/** Outline (names/descriptions) current, and the quiz translated when the course has a monday.com board. */
export function deliverablesDone(f: CourseFacts, code: string): boolean {
	if (code === SOURCE_LANGUAGE.code) return true;
	const l = factsFor(f, code);
	const outline = (l.scaffolding?.translated ?? 0) >= f.scaffoldingTotal;
	return outline && (!f.mondayBoardId || l.latestJobs.quiz === 'completed');
}

/** Done / needs attention per step; the first step not done is "current", later ones "todo". */
export function stepStates(f: CourseFacts): Record<StepId, StepState> {
	const r = f.readiness;
	const hasLessons = f.lessonCount > 0;
	const langs = f.production.map((c) => factsFor(f, c));
	const targets = targetsOf(f);
	const done: Record<StepId, boolean> = {
		course: hasLessons && !!f.boxFolderId,
		scripts: hasLessons && r.noScript === 0,
		split: hasLessons && r.split === r.total,
		translate: hasLessons && targets.length > 0 && targets.every((c) => isTranslated(f, c)),
		audio: hasLessons && f.production.every((c) => isVoiced(f, c)),
		deliverables: hasLessons && targets.every((c) => deliverablesDone(f, c)),
		audit: hasLessons && langs.every((l) => l.audit?.ok === true)
	};
	const attention: Record<StepId, boolean> = {
		course: hasLessons && !f.boxFolderId,
		scripts: false,
		split: r.stale > 0,
		translate: langs.some((l) => l.latestJobs.translate === 'failed' || (l.scaffolding?.flagged ?? 0) > 0),
		audio: langs.some((l) => l.latestJobs.generate === 'failed'),
		deliverables: langs.some((l) => l.latestJobs.quiz === 'failed'),
		audit: langs.some((l) => l.audit?.ok === false)
	};
	let currentFound = false;
	const states = {} as Record<StepId, StepState>;
	for (const { id } of PIPELINE_STEPS) {
		if (attention[id]) states[id] = 'attention';
		else if (done[id]) states[id] = 'done';
		else if (!currentFound) states[id] = 'current';
		else states[id] = 'todo';
		if (!done[id]) currentFound = true;
	}
	return states;
}

export type NextAction = 'import' | 'box-folder' | 'upload' | 'split' | 'translate' | 'audio' | 'deliverables' | 'audit' | 'none';

export interface NextStep {
	step: StepId | null;
	action: NextAction;
	title: string;
	detail: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The one recommended action, following the step order. */
export function nextStep(f: CourseFacts): NextStep {
	const r = f.readiness;
	if (f.lessonCount === 0)
		return { step: 'course', action: 'import', title: 'Import the structure', detail: 'Sections and lessons from monday.com or a JSON file.' };
	if (!f.boxFolderId)
		return { step: 'course', action: 'box-folder', title: 'Set the Box folder', detail: 'Audio, outline and quiz files go there.' };
	if (r.noScript > 0)
		return { step: 'scripts', action: 'upload', title: 'Upload scripts', detail: `${plural(r.noScript, 'lesson has', 'lessons have')} no script yet.` };
	if (r.notSplit + r.stale > 0) {
		const parts = [r.notSplit && `${r.notSplit} not split`, r.stale && `${r.stale} changed after the split`].filter(Boolean);
		return { step: 'split', action: 'split', title: r.notSplit ? 'Split scripts' : 'Re-split changed scripts', detail: `${plural(r.notSplit + r.stale, 'lesson')}: ${parts.join(', ')}.` };
	}
	const targets = targetsOf(f);
	const untranslated = targets.filter((c) => !isTranslated(f, c));
	if (untranslated.length)
		return { step: 'translate', action: 'translate', title: 'Translate', detail: `${untranslated.map((c) => c.toUpperCase()).join(', ')} not fully translated.` };
	const silent = f.production.filter((c) => !isVoiced(f, c));
	if (silent.length)
		return { step: 'audio', action: 'audio', title: 'Generate audio', detail: `${silent.map((c) => c.toUpperCase()).join(', ')} missing audio.` };
	const undelivered = targets.filter((c) => !deliverablesDone(f, c));
	if (undelivered.length)
		return { step: 'deliverables', action: 'deliverables', title: 'Deliverables', detail: `Outline${f.mondayBoardId ? ' or quiz' : ''} not done for ${undelivered.map((c) => c.toUpperCase()).join(', ')}.` };
	const unaudited = f.production.filter((c) => factsFor(f, c).audit?.ok !== true);
	if (unaudited.length)
		return { step: 'audit', action: 'audit', title: 'Audit', detail: `${unaudited.map((c) => c.toUpperCase()).join(', ')} not audited or not passing.` };
	return { step: null, action: 'none', title: 'All done', detail: 'Every step is complete in every language.' };
}

export type ChipTone = 'done' | 'progress' | 'running' | 'attention' | 'todo';
export interface LanguageChip {
	label: string;
	tone: ChipTone;
}

/** One status per language for tables: running > attention > furthest stage reached. */
export function languageChip(f: CourseFacts, code: string): LanguageChip {
	const l = factsFor(f, code);
	const pct = (n: number) => (f.segmentCount ? Math.floor((n / f.segmentCount) * 100) : 0);
	if (active(l.latestJobs.generate)) return { label: 'Generating audio…', tone: 'running' };
	if (active(l.latestJobs.translate)) return { label: 'Translating…', tone: 'running' };
	if (l.audit?.ok === false || l.latestJobs.generate === 'failed' || l.latestJobs.translate === 'failed')
		return { label: 'Needs attention', tone: 'attention' };
	if (l.audit?.ok) return { label: 'Audited', tone: 'done' };
	if (f.segmentCount > 0 && isVoiced(f, code)) return { label: 'Audio ready', tone: 'done' };
	if (l.audioReady > 0) return { label: `Audio ${pct(l.audioReady)}%`, tone: 'progress' };
	if (code !== SOURCE_LANGUAGE.code && isTranslated(f, code)) return { label: 'Translated', tone: 'progress' };
	if (code !== SOURCE_LANGUAGE.code && l.translated > 0) return { label: `Translated ${pct(l.translated)}%`, tone: 'progress' };
	if (code === SOURCE_LANGUAGE.code && f.segmentCount > 0) return { label: 'Split', tone: 'progress' };
	return { label: 'Not started', tone: 'todo' };
}

/** Newest status per job type and the newest audio audit, per language, from a course's jobs (newest first). */
export function languageJobFacts(jobs: ProcessingJob[]): Map<string, Pick<LanguageFacts, 'latestJobs' | 'audit'>> {
	const result = new Map<string, Pick<LanguageFacts, 'latestJobs' | 'audit'>>();
	for (const j of jobs) {
		if (!j.targetLanguage) continue;
		// Segments.txt / Script.txt runs are their own kind; they don't stand for the audio.
		if (j.type === 'generate' && (j.progress.options?.segmentsOnly === 'true' || j.progress.options?.scriptOnly === 'true')) continue;
		const entry = result.get(j.targetLanguage) ?? { latestJobs: {}, audit: null };
		result.set(j.targetLanguage, entry);
		if (!(j.type in entry.latestJobs)) {
			entry.latestJobs[j.type] = j.status;
			if (j.type === 'generate' && j.progress.audit) entry.audit = { ok: j.progress.audit.ok, problems: j.progress.audit.problems.length };
		}
	}
	return result;
}

/** Facts for one course from GET /courses/:id plus its jobs (GET /courses/:id/jobs). */
export function factsFromCourse(course: CourseStructure, jobs: ProcessingJob[], production: string[]): CourseFacts {
	const lessons = [...course.sections.flatMap((s) => s.lessons), ...course.unsectionedLessons];
	const sectionedLessons = course.sections.flatMap((s) => s.lessons);
	const jobFacts = languageJobFacts(jobs);
	const codes = new Set([SOURCE_LANGUAGE.code, ...course.coverage.map((c) => c.language), ...jobFacts.keys(), ...production]);
	const scaffolding = (code: string) => {
		const rows: { language: string; stale: boolean; review: { status: string | null } }[] = [
			...course.translations,
			...course.sections.flatMap((s) => s.translations),
			...sectionedLessons.flatMap((l) => l.translations)
		].filter((t) => t.language === code);
		return { translated: rows.filter((t) => !t.stale).length, flagged: rows.filter((t) => t.review.status === 'flagged').length };
	};
	return {
		lessonCount: lessons.length,
		segmentCount: course.segmentCount,
		scaffoldingTotal: 1 + course.sections.length + sectionedLessons.length,
		boxFolderId: course.boxFolderId,
		mondayBoardId: course.mondayBoardId,
		readiness: course.readiness,
		production,
		languages: [...codes].map((code) => {
			const cov = course.coverage.find((c) => c.language === code);
			const jf = jobFacts.get(code);
			return {
				language: code,
				translated: code === SOURCE_LANGUAGE.code ? course.segmentCount : (cov?.translated ?? 0),
				audioReady: cov?.audioReady ?? 0,
				scaffolding: code === SOURCE_LANGUAGE.code ? null : scaffolding(code),
				audit: jf?.audit ?? null,
				latestJobs: jf?.latestJobs ?? {}
			};
		})
	};
}

/** English + the targets with a voice in Settings; every language when none is set (or not loaded). */
export function productionLanguages(all: readonly { code: string }[], voiceLanguages: string[] | null): string[] {
	const codes = all.map((l) => l.code);
	if (!voiceLanguages?.length) return codes;
	return codes.filter((c) => c === SOURCE_LANGUAGE.code || voiceLanguages.includes(c));
}

/** Collapsible sections of the course page that the pipeline cards point to. */
export type CourseSection = 'lessons' | 'requests' | 'names' | 'quiz' | 'usage';
