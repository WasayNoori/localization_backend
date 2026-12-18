// The seven steps of localizing a course, and where a course stands in them.
// Pure functions over facts the backend already returns (readiness, coverage,
// scaffolding counts, newest job per kind) — shared by the Home page and the
// course page so both say the same thing.
import { SOURCE_LANGUAGE } from '../config/languages';
import type { CourseReadiness, CourseStructure } from '../types/catalog';
import type { AudioAudit, JobStatus, ProcessingJob } from '../types/jobs';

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
	/** Newest audio job's audit: ok = complete; problems = things wrong; missing = lessons not done yet (not errors). */
	audit: LanguageAudit | null;
	/** Newest job status per type (translate, generate, quiz…). */
	latestJobs: Record<string, JobStatus>;
}

export interface LanguageAudit {
	ok: boolean;
	problems: number;
	missing: number;
	/** Another job in this language finished after the audit, so its findings may no longer hold: neutral, never attention. */
	outdated: boolean;
	/** The full audit, when the facts come from the course's jobs. */
	detail?: AudioAudit;
}

/** Lessons an audit lists as missing something; course-level items (quiz, outline) count one each. */
export function missingCount(audit: AudioAudit): number {
	const lessons = new Set<string>();
	let courseLevel = 0;
	for (const m of audit.missing ?? []) {
		if (m.lessonIds.length) m.lessonIds.forEach((id) => lessons.add(id));
		else courseLevel++;
	}
	return lessons.size + courseLevel;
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

const codes = (list: string[]) => list.map((c) => c.toUpperCase()).join(', ');

/** Why a step needs attention, in a few words ("Flagged names · FR, ES"); absent = it doesn't. */
export function attentionReasons(f: CourseFacts): Partial<Record<StepId, string>> {
	const hasLessons = f.lessonCount > 0;
	const langs = f.production.map((c) => factsFor(f, c));
	const where = (test: (l: LanguageFacts) => boolean) => langs.filter(test).map((l) => l.language);
	const reasons: Partial<Record<StepId, string>> = {};
	const add = (step: StepId, label: string, list: string[]) => {
		if (!list.length) return;
		const text = `${label} · ${codes(list)}`;
		reasons[step] = reasons[step] ? `${reasons[step]}; ${text}` : text;
	};
	if (hasLessons && !f.boxFolderId) reasons.course = 'No Box folder';
	if (f.readiness.stale > 0) reasons.split = `${f.readiness.stale} changed after split`;
	add('translate', 'Flagged names', where((l) => (l.scaffolding?.flagged ?? 0) > 0));
	add('translate', 'Job failed', where((l) => l.latestJobs.translate === 'failed'));
	add('audio', 'Job failed', where((l) => l.latestJobs.generate === 'failed'));
	add('deliverables', 'Quiz failed', where((l) => l.latestJobs.quiz === 'failed'));
	add('audit', 'Problems', where((l) => !l.audit?.outdated && (l.audit?.problems ?? 0) > 0));
	return reasons;
}

/** Languages with names or descriptions Claude flagged, in production order. */
export function flaggedLanguages(f: CourseFacts): string[] {
	return f.production.filter((c) => (factsFor(f, c).scaffolding?.flagged ?? 0) > 0);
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
		audit: hasLessons && langs.every((l) => l.audit?.ok === true && !l.audit.outdated)
	};
	const reasons = attentionReasons(f);
	let currentFound = false;
	const states = {} as Record<StepId, StepState>;
	for (const { id } of PIPELINE_STEPS) {
		if (reasons[id]) states[id] = 'attention';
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
	const unaudited = f.production.filter((c) => factsFor(f, c).audit?.ok !== true || factsFor(f, c).audit?.outdated);
	if (unaudited.length)
		return { step: 'audit', action: 'audit', title: 'Audit', detail: `${unaudited.map((c) => c.toUpperCase()).join(', ')} not audited, audit out of date, or not complete.` };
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
	// Missing work (no script yet…) isn't attention — the stage chips below show how far it got.
	if ((!l.audit?.outdated && (l.audit?.problems ?? 0) > 0) || l.latestJobs.generate === 'failed' || l.latestJobs.translate === 'failed')
		return { label: 'Needs attention', tone: 'attention' };
	if (l.audit?.ok && !l.audit.outdated) return { label: 'Audited', tone: 'done' };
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
	// Segments.txt / Script.txt runs are their own kind; they don't stand for the audio or change what an audit checks.
	const newest = jobs.filter(
		(j, i) =>
			j.targetLanguage &&
			!(j.type === 'generate' && (j.progress.options?.segmentsOnly === 'true' || j.progress.options?.scriptOnly === 'true')) &&
			jobs.findIndex((k) => k.targetLanguage === j.targetLanguage && k.type === j.type && !(k.type === 'generate' && (k.progress.options?.segmentsOnly === 'true' || k.progress.options?.scriptOnly === 'true'))) === i
	);
	const lastCompleted = new Map<string, number>();
	for (const j of newest)
		if (j.status === 'completed') lastCompleted.set(j.targetLanguage!, Math.max(lastCompleted.get(j.targetLanguage!) ?? 0, Date.parse(j.updatedAt)));
	for (const j of newest) {
		const code = j.targetLanguage!;
		const entry = result.get(code) ?? { latestJobs: {}, audit: null };
		result.set(code, entry);
		const a = j.type === 'generate' ? j.progress.audit : undefined;
		// An audio job failed only by its audit is shown in the Audit column, not again as a failed job.
		const auditOnly = j.status === 'failed' && !!a && !j.progress.error && !j.progress.failed?.length;
		entry.latestJobs[j.type] = auditOnly ? 'completed' : j.status;
		if (a) {
			const outdated = (lastCompleted.get(code) ?? 0) > Date.parse(a.checkedAt);
			entry.audit = { ok: a.ok, problems: a.problems.length, missing: missingCount(a), outdated, detail: a };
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
