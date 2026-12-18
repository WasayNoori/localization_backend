<script lang="ts">
	import CourseJobsPanel from '$lib/components/course-jobs-panel.svelte';
	import QuizTranslationPanel from '$lib/modules/quiz/quiz-translation-panel.svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { correctCourseScaffolding, saveOutlineToBox, translateCourseScaffolding } from '$lib/api/courses';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';
	import ReleasedBanner from '$lib/components/released-banner.svelte';
	import type { ScaffoldingCorrections, ScaffoldingMode, ScaffoldingReview } from '$lib/types/catalog';
	import LocalizedText from '$lib/components/localized-text.svelte';
	import TranslationStatus from '$lib/components/translation-status.svelte';
	import CorrectionForm from '$lib/components/correction-form.svelte';
	import CourseCharactersPanel from '$lib/components/course-characters-panel.svelte';
	import NameLengthFlag from '$lib/components/name-length-flag.svelte';
	import { TILE_NAME_MAX_CHARS, isTooLongForTile } from '$lib/config/limits';
	import { buildScaffoldingExport, downloadScaffoldingExport, outlineReadiness } from '$lib/localization/scaffolding-export';
	import { buildOutlineWorkbook, downloadOutlineWorkbook } from '$lib/localization/outline-excel-export';
	import { getLessonLocalization, splitLesson } from '$lib/api/lessons';
	import CourseStatusPill from '$lib/components/course-status-pill.svelte';
	import CoverageBar from '$lib/components/coverage-bar.svelte';
	import LanguageChips from '$lib/components/language-chips.svelte';
	import RequestDialog from '$lib/components/request-dialog.svelte';
	import ResultNotice from '$lib/components/result-notice.svelte';
	import { DEFAULT_LANGUAGE, TARGET_LANGUAGES, findAudioLanguage, findLanguage } from '$lib/config/languages';
	import { audioPercent, coverageFor } from '$lib/localization/coverage';
	import { describeOutcomes, runLessonRequest, type LessonRequestAction } from '$lib/localization/lesson-request';
	import { describeLoss } from '$lib/localization/split-readiness';
	import { STALE_SPLIT_LABEL, lessonStageLabel } from '$lib/localization/status-labels';
	import type { CourseStructureLesson, CourseStructureSection } from '$lib/types/catalog';
	import type { Notice } from '$lib/types/notice';
	import { tick, untrack } from 'svelte';
	import { getTtsOptions } from '$lib/api/voice-settings';
	import { AUDIO_LANGUAGES } from '$lib/config/languages';
	import CourseLanguagesGrid from '$lib/components/course-languages-grid.svelte';
	import NextStepCard from '$lib/components/next-step-card.svelte';
	import PipelineStepper from '$lib/components/pipeline-stepper.svelte';
	import { attentionReasons, factsFromCourse, factsFor, flaggedLanguages, nextStep, productionLanguages, stepStates, type CourseSection, type StepId } from '$lib/localization/pipeline';

	let { data } = $props();
	const course = $derived(data.course);

	// Pipeline: where the course stands in the seven steps, and the one next action.
	const production = $derived(productionLanguages(AUDIO_LANGUAGES, data.voices?.map((v) => v.targetLanguage) ?? null));
	const facts = $derived(factsFromCourse(course, data.jobs, production));
	/** Released courses are read-only: actions below sit in a disabled fieldset; the backend refuses changes anyway. */
	const released = $derived(course.status === 'Released');
	const states = $derived(stepStates(facts));
	const reasons = $derived(attentionReasons(facts));
	const next = $derived(nextStep(facts));
	let voiceNames = $state<Record<string, string>>({});
	untrack(() =>
		void getTtsOptions()
			.then((o) => (voiceNames = Object.fromEntries(o.voices.map((v) => [v.voiceId, v.name]))))
			.catch(() => {})
	);
	// The sections below the pipeline are collapsible; the cards can open one and scroll to it.
	let opened = $state<Record<CourseSection, boolean>>({ lessons: true, requests: false, names: false, quiz: false, usage: false });
	function openSection(section: CourseSection) {
		opened[section] = true;
		requestAnimationFrame(() => document.getElementById(`section-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
	}

	/** A stepper tile: go where that step is done — or, when it needs attention, where it's fixed. */
	async function goToStep(step: StepId) {
		switch (step) {
			case 'course':
				if (!course.boxFolderId) return goto(`/courses/${encodeURIComponent(course.id)}/edit`);
				return openSection('usage');
			case 'scripts':
				return openSection('lessons');
			case 'translate': {
				// Flagged names are fixed in the Lessons list, filtered to what Claude flagged.
				const flagged = flaggedLanguages(facts);
				if (flagged.length) return showFlagged(flagged[0]);
				return openSection('requests');
			}
			case 'deliverables':
				return openSection(facts.production.some((c) => factsFor(facts, c).latestJobs.quiz === 'failed') ? 'quiz' : 'names');
			default:
				return openSection('requests');
		}
	}
	/** The Lessons list in one language, narrowed to what Claude flagged there. */
	async function showFlagged(code: string) {
		await goto(`?lang=${code}&flagged=1`, { noScroll: true, keepFocus: true });
		openSection('lessons');
	}
	/** Remounting the jobs panel makes it load and poll jobs started from the Next step card. */
	let jobsKey = $state(0);
	async function jobsStarted() {
		jobsKey++;
		await invalidateAll();
	}
	const lessonTotal = $derived(course.sections.reduce((n, s) => n + s.lessons.length, 0));

	// Which language names/descriptions are shown in (?lang=); untranslated ones fall back to muted English.
	const titleLang = $derived(findLanguage(page.url.searchParams.get('lang'))?.code ?? 'en');
	const allLessons = $derived(course.sections.flatMap((s) => s.lessons));
	const titleTotal = $derived(1 + course.sections.length + allLessons.length);
	type Reviewed = { language: string; stale: boolean; review: ScaffoldingReview };
	/** Current (not stale) translations, Claude flags and names too long for a website tile, for one language. */
	function scaffoldingStats(code: string): { done: number; flagged: number; tooLong: number } {
		const lists: Reviewed[][] = [course.translations, ...course.sections.map((s) => s.translations), ...allLessons.map((l) => l.translations)];
		const rows = lists.flatMap((list) => list.filter((t) => t.language === code));
		const names = [
			...course.sections.map((s) => s.translations.find((t) => t.language === code)?.title),
			...allLessons.map((l) => l.translations.find((t) => t.language === code)?.lessonName)
		];
		return {
			done: rows.filter((t) => !t.stale).length,
			flagged: rows.filter((t) => t.review.status === 'flagged').length,
			tooLong: names.filter(isTooLongForTile).length
		};
	}
	const tr = <T extends { language: string }>(list: T[]) => list.find((t) => t.language === titleLang);
	const courseTr = $derived(tr(course.translations));
	const isFlagged = (list: Reviewed[]) => list.some((t) => t.language === titleLang && t.review.status === 'flagged');
	/** Flags in the shown language without a suggested fix (older flags) — "Get suggested fixes" re-checks them. */
	const unsuggested = $derived(
		[course.translations, ...course.sections.map((s) => s.translations), ...allLessons.map((l) => l.translations)]
			.flatMap((list) => list.filter((t) => t.language === titleLang && t.review.status === 'flagged'))
			.filter((t) => !t.review.suggestion || Object.keys(t.review.suggestion).length === 0).length
	);

	// With a language, ?flagged=1 narrows the outline to what Claude flagged and ?long=1 to names too long for a tile.
	interface OutlineFilter {
		label: string;
		empty: string;
		section: (s: CourseStructureSection) => boolean;
		lesson: (l: CourseStructureLesson) => boolean;
	}
	const filter = $derived.by((): OutlineFilter | null => {
		if (titleLang === 'en') return null;
		const code = titleLang.toUpperCase();
		if (page.url.searchParams.get('flagged') === '1')
			return {
				label: `Showing only what Claude flagged in ${code}.`,
				empty: `Nothing is flagged in ${code} — all clear.`,
				section: (s) => isFlagged(s.translations),
				lesson: (l) => isFlagged(l.translations)
			};
		if (page.url.searchParams.get('long') === '1')
			return {
				label: `Showing only ${code} names longer than ${TILE_NAME_MAX_CHARS} characters (the website tile shrinks the font). Use Edit to shorten them.`,
				empty: `No ${code} name is longer than ${TILE_NAME_MAX_CHARS} characters — all clear.`,
				section: (s) => isTooLongForTile(tr(s.translations)?.title),
				lesson: (l) => isTooLongForTile(tr(l.translations)?.lessonName)
			};
		return null;
	});
	const visibleSections = $derived(
		filter
			? course.sections
					.map((s) => ({ ...s, lessons: filter.section(s) ? s.lessons : s.lessons.filter(filter.lesson) }))
					.filter((s) => filter.section(s) || s.lessons.length > 0)
			: course.sections
	);

	let confirmAll = $state<string | null>(null);

	// Which item's correction form is open: 'course' | 'section:<id>' | 'lesson:<id>'.
	let editing = $state<string | null>(null);
	/** Claude's suggested fix the open form starts from ("Use suggestion…"); null = the stored text. */
	let prefill = $state<Record<string, string> | null>(null);
	async function edit(target: string | null, suggestion: Record<string, string> | null = null) {
		// The form reads its fields when it opens: close it first so switching to the suggestion takes effect.
		if (editing === target && target !== null) {
			editing = null;
			await tick();
		}
		editing = target;
		prefill = suggestion;
	}
	async function saveCorrection(corrections: ScaffoldingCorrections) {
		await correctCourseScaffolding(course.id, titleLang, corrections);
		editing = null;
		prefill = null;
		await invalidateAll();
	}

	async function translateScaffolding(code: string, mode: ScaffoldingMode) {
		confirmAll = null;
		const name = findLanguage(code)?.name ?? code;
		busy = true;
		notice = { kind: 'working', title: mode === 'flagged' ? `Claude is re-checking the ${name} flags…` : `Translating course scaffolding to ${name}…` };
		try {
			const r = await translateCourseScaffolding(course.id, code, mode);
			const sent = r.translated.course + r.translated.sections + r.translated.lessons;
			const lines = [
				mode === 'flagged'
					? `${r.rechecked ?? 0} flagged name(s)/description(s) re-checked — nothing re-translated (DeepL only for retries).`
					: sent === 0
					? 'Everything was already translated and up to date.'
					: `${r.translated.sections} section titles, ${r.translated.lessons} lessons (name + description)${r.translated.course ? ' and the course name' : ''} translated.`
			];
			if (r.keptCorrections > 0) lines.push(`${r.keptCorrections} hand correction(s) kept as they are.`);
			if (r.review.ran) {
				lines.push(
					r.review.flagged === 0
						? 'Claude found nothing clearly wrong.'
						: `Claude flagged ${r.review.flagged} item(s) as clearly wrong, each with a suggested fix — view titles in ${code.toUpperCase()} to see them.`
				);
				if (r.review.retried)
					lines.push(
						`${r.review.retried} flagged item(s) retried with DeepL using Claude's instruction: ${r.review.retryFixed} came back right (suggested as "DeepL retry"), the rest keep Claude's wording.`
					);
			}
			notice = {
				kind: r.review.error ? 'partial' : 'success',
				title: `Scaffolding: ${name}`,
				lines,
				errors: r.review.error ? [`Claude review unavailable — translations saved, not reviewed. ${r.review.error}`] : []
			};
			await invalidateAll();
		} catch (err) {
			notice = { kind: 'error', title: 'Scaffolding translation failed — nothing saved', lines: [err instanceof Error ? err.message : String(err)] };
		} finally {
			busy = false;
		}
	}
	let notice = $state<Notice | null>(null);
	let busy = $state(false);
	let requestFor = $state<{ lesson: CourseStructureLesson; number: string } | null>(null);
	/** Lesson waiting for the re-split confirmation (its script changed after the split). */
	let resplitFor = $state<CourseStructureLesson | null>(null);
	/** CSS class per split status (styles below). */
	const STAGE_CLASS = { split: 'parsed', stale: 'parsed', 'not-split': 'unparsed', 'no-script': 'noscript' } as const;

	let exporting = $state(false);
	// The outline goes to Box only once it's fully translated (and current) in that language —
	// otherwise the workbook would carry English. The download stays available for review.
	const readiness = $derived(outlineReadiness(course, titleLang));
	const outlineReady = $derived(readiness.untranslated === 0 && readiness.stale === 0);
	const notReadyReason = $derived(
		[
			readiness.untranslated ? `${readiness.untranslated} item(s) not translated yet` : '',
			readiness.stale ? `${readiness.stale} item(s) outdated (English changed since)` : ''
		]
			.filter(Boolean)
			.join(', ')
	);
	/** Builds the outline workbook here and stores it in the course's Box folder, replacing the previous one. */
	async function exportExcelToBox() {
		exporting = true;
		const lang = titleLang;
		try {
			const saved = await saveOutlineToBox(course.id, lang, await buildOutlineWorkbook(course, lang));
			notice = {
				kind: 'success',
				title: saved.unchanged ? `Outline in Box is already up to date (${lang.toUpperCase()})` : `Outline saved to Box (${lang.toUpperCase()})`,
				lines: [saved.path]
			};
		} catch (err) {
			notice = { kind: 'error', title: 'Saving the outline to Box failed', lines: [err instanceof Error ? err.message : String(err)] };
		} finally {
			exporting = false;
		}
	}
	async function downloadExcel() {
		try {
			await downloadOutlineWorkbook(course, titleLang);
		} catch (err) {
			notice = { kind: 'error', title: 'Excel export failed', lines: [err instanceof Error ? err.message : String(err)] };
		}
	}

	const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

	const lessonHref = (lessonId: string) =>
		`/courses/${encodeURIComponent(course.id)}/lessons/${encodeURIComponent(lessonId)}`;

	function coverageDetail(code: string): string {
		const c = coverageFor(course.coverage, code);
		if (!c || (c.translated === 0 && c.audioReady === 0)) return 'Not started';
		if (code === 'en') return `${c.audioReady} of ${course.segmentCount} segments with audio · ${c.lessonsComplete} of ${lessonTotal} lessons complete`;
		return `${c.translated} of ${course.segmentCount} segments translated · ${c.lessonsComplete} of ${lessonTotal} lessons complete`;
	}

	/** Splits one lesson; `resplit` (after the confirmation) re-splits one already split. */
	async function split(lesson: CourseStructureLesson, resplit = false) {
		resplitFor = null;
		busy = true;
		notice = { kind: 'working', title: `Splitting ${lesson.lessonName}…` };
		try {
			const result = await splitLesson(lesson.id, { resplit });
			notice = { kind: 'success', title: `Split ${lesson.lessonName}`, lines: [`${result.segmentCount} segments`] };
			await invalidateAll();
		} catch (err) {
			notice = { kind: 'error', title: 'Split failed', lines: [err instanceof Error ? err.message : String(err)] };
		} finally {
			busy = false;
		}
	}

	async function submitRequest(req: { languages: string[]; action: LessonRequestAction }) {
		if (!requestFor) return;
		const { lesson, number } = requestFor;
		requestFor = null;
		busy = true;
		notice = { kind: 'working', title: `Working on ${number} ${lesson.lessonName}…` };
		const outcomes = await runLessonRequest(lesson.id, req.languages, req.action);
		// Errors carry segment ids; look up their numbers so the list is readable.
		const numbers = new Map<string, string>();
		if (outcomes.some((o) => o.errors.length)) {
			const view = await getLessonLocalization(lesson.id, req.languages[0]).catch(() => null);
			for (const s of view?.segments ?? []) numbers.set(s.id, String(s.sequenceIndex + 1));
		}
		const summary = describeOutcomes(
			outcomes,
			(code) => findAudioLanguage(code)?.label ?? code,
			(id) => numbers.get(id) ?? id.slice(0, 8)
		);
		notice = { ...summary, title: `${number} ${lesson.lessonName}: ${summary.title.toLowerCase()}` };
		busy = false;
		await invalidateAll();
	}
</script>

<svelte:head><title>{course.courseName} · Localization</title></svelte:head>

<nav class="breadcrumb" aria-label="Breadcrumb">
	<a href="/courses">Courses</a><span aria-hidden="true">/</span><span aria-current="page">{course.courseName}</span>
</nav>

<div class="heading">
	<div>
		<div class="title-row">
			<h1 class="page-title"><LocalizedText english={course.courseName} translation={courseTr?.courseName} language={titleLang} /></h1>
			<CourseStatusPill status={course.status} />
		</div>
		{#if course.description}
			<p class="course-desc">
				<LocalizedText english={course.description} translation={courseTr?.description} language={titleLang} />
			</p>
		{/if}
		<TranslationStatus
			language={titleLang}
			english={course.description ? `${course.courseName} — ${course.description}` : course.courseName}
			translated={!!courseTr}
			stale={courseTr?.stale}
			review={courseTr?.review}
			missingLabel="Course name not translated yet"
			onedit={() => edit('course')}
			onsuggest={(sug) => edit('course', sug)}
		/>
		{#if editing === 'course' && courseTr}
			<CorrectionForm
				language={titleLang}
				fields={[
					{ key: 'courseName', label: 'Course name', english: course.courseName, value: prefill?.courseName ?? courseTr.courseName, current: courseTr.courseName },
					...(course.description && courseTr.description !== null
						? [{ key: 'courseDescription', label: 'Course description', english: course.description, value: prefill?.description ?? courseTr.description, current: courseTr.description, multiline: true }]
						: [])
				]}
				onsave={(v) => saveCorrection(v)}
				oncancel={() => edit(null)}
			/>
		{/if}
		<p class="meta">
			<span class="mono">{course.id}</span> · {course.sections.length} sections ·
			{lessonTotal} lessons · {course.segmentCount} segments ·
			{#if course.boxFolderId}
				<a href="https://app.box.com/folder/{course.boxFolderId}" target="_blank" rel="noreferrer">Box folder <span class="mono">{course.boxFolderId}</span></a>
			{:else}
				<span class="no-box">No Box folder</span> (<a href="/courses/{encodeURIComponent(course.id)}/edit">set it</a>)
			{/if}
			{#if course.mondayBoardId}
				· <a href="https://hawkridgesys.monday.com/boards/{course.mondayBoardId}" target="_blank" rel="noreferrer">Monday board <span class="mono">{course.mondayBoardId}</span></a>
			{/if}
		</p>
	</div>
	<div class="course-action">
		<div class="detail-actions">
			<a class="btn btn-sm" href="/courses/{encodeURIComponent(course.id)}/edit">Edit details</a>
			{#if !released}
				<a class="btn btn-sm" href="/courses/import?courseId={encodeURIComponent(course.id)}">Import JSON</a>
				<a class="btn btn-sm" href="/courses/import?courseId={encodeURIComponent(course.id)}&mode=files">Upload scripts</a>
				{#if course.mondayBoardId}<a class="btn btn-sm" href="/courses/import?courseId={encodeURIComponent(course.id)}&mode=monday">Import from Monday</a>{/if}
			{/if}
		</div>
	</div>
</div>

{#if released}<ReleasedBanner courseId={course.id} />{/if}

<PipelineStepper {states} {reasons} onselect={goToStep} />

<fieldset class="lock" disabled={released}>

<div class="pipeline">
	<NextStepCard
		courseId={course.id}
		{facts}
		{next}
		jobs={data.jobs}
		voices={data.voices}
		{voiceNames}
		onstarted={jobsStarted}
		onopen={openSection}
	/>
	<CourseLanguagesGrid {facts} voices={data.voices} {voiceNames} onopen={openSection} onflagged={showFlagged} />
</div>

{#if notice}
	<ResultNotice {notice} ondismiss={() => (notice = null)} />
{/if}

<details class="block" id="section-lessons" bind:open={opened.lessons}>
	<summary><h2>Lessons</h2><span class="block-meta">{course.sections.length} sections · {lessonTotal} lessons · {course.readiness.split} split</span></summary>
	<div class="block-body">
		<nav class="title-langs" aria-label="Show names and descriptions in">
			<span>Show in</span>
			<a href="?" aria-current={titleLang === 'en' ? 'page' : undefined} data-sveltekit-noscroll>EN</a>
			{#each TARGET_LANGUAGES as lang (lang.code)}
				<a href="?lang={lang.code}" aria-current={titleLang === lang.code ? 'page' : undefined} data-sveltekit-noscroll>{lang.label}</a>
			{/each}
			<button
				type="button"
				class="btn btn-sm export"
				onclick={() => downloadScaffoldingExport(buildScaffoldingExport(course, titleLang))}
				>Export JSON ({titleLang.toUpperCase()})</button
			>
			<button
				type="button"
				class="btn btn-sm"
				disabled={exporting || !course.boxFolderId || !outlineReady}
				title={!course.boxFolderId
					? 'Set the course\'s Box folder first'
					: !outlineReady
						? `Not available until the ${titleLang.toUpperCase()} outline is fully translated: ${notReadyReason} — use Course scaffolding below`
						: `Saves ${titleLang.toUpperCase()}/${course.id} Outline ${titleLang.toUpperCase()}.xlsx in the course's Box folder, replacing the previous one`}
				onclick={exportExcelToBox}>{exporting ? 'Saving to Box…' : `Excel to Box (${titleLang.toUpperCase()})`}</button
			>
			<button type="button" class="link-btn" onclick={downloadExcel} title="Download the workbook instead">download</button>
			{#if course.boxFolderId && !outlineReady}<span class="not-ready">Excel to Box: {notReadyReason}</span>{/if}
		</nav>
		<div class="sections">
			{#if filter}
				<p class="filter-note">
					{filter.label}
					{#if page.url.searchParams.get('flagged') === '1' && flaggedLanguages(facts).some((c) => c !== titleLang)}
						Also flagged:
						{#each flaggedLanguages(facts).filter((c) => c !== titleLang) as code (code)}<a class="mono" href="?lang={code}&flagged=1" data-sveltekit-noscroll>{code.toUpperCase()}</a>{' '}{/each}
					{/if}
					<a href="?lang={titleLang}" data-sveltekit-noscroll>Show everything</a>
				</p>
				{#if page.url.searchParams.get('flagged') === '1' && unsuggested > 0}
					<p class="filter-note">
						{unsuggested} flag(s) here have no suggested fix yet (flagged before suggestions existed).
						<button
							type="button"
							class="btn btn-sm"
							disabled={busy}
							title="Claude re-checks the {titleLang.toUpperCase()} flags; each is retried once with DeepL using Claude's instruction. Nothing changes until you use a suggestion. A flag Claude no longer stands by is cleared."
							onclick={() => translateScaffolding(titleLang, 'flagged')}>Get suggested fixes</button
						>
					</p>
				{/if}
				{#if visibleSections.length === 0}
					<p class="card empty-flagged">{filter.empty}</p>
				{/if}
			{/if}
			{#each visibleSections as section, sectionIndex (section.id)}
				{@const st = tr(section.translations)}
				<details
					class="card section"
					open={!!filter ||
						sectionIndex === 0 ||
						editing === `section:${section.id}` ||
						isFlagged(section.translations) ||
						section.lessons.some((l) => isFlagged(l.translations))}
				>
					<summary>
						<span class="mono idx">S{section.sectionIndex}</span>
						<span class="section-title"
							><LocalizedText english={section.title} translation={st?.title} language={titleLang} /><NameLengthFlag
								text={titleLang === 'en' ? section.title : st?.title}
							/><TranslationStatus
								language={titleLang}
								english={section.title}
								translated={!!st}
								stale={st?.stale}
								review={st?.review}
								missingLabel="Not translated yet"
								onedit={() => edit(`section:${section.id}`)}
								onsuggest={(sug) => edit(`section:${section.id}`, sug)}
							/></span
						>
						<span class="section-meta">
							{section.lessons.length} lessons · {section.lessons.filter((l) => l.splitStatus === 'split').length} split
						</span>
					</summary>
					{#if editing === `section:${section.id}` && st}
						<div class="section-edit">
							<CorrectionForm
								language={titleLang}
								fields={[{ key: 'title', label: 'Section title', english: section.title, value: prefill?.title ?? st.title, current: st.title, maxChars: TILE_NAME_MAX_CHARS }]}
								onsave={(v) => saveCorrection({ sections: [{ sectionId: section.id, title: v.title }] })}
								oncancel={() => edit(null)}
							/>
						</div>
					{/if}
					{#each section.lessons as lesson (lesson.id)}
						{@const number = `${section.sectionIndex}.${lesson.position ?? '?'}`}
						{@const stage = lesson.splitStatus}
						{@const hasSegments = stage === 'split' || stage === 'stale'}
						{@const lt = tr(lesson.translations)}
						<div class="lesson">
							<span class="mono num">{number}</span>
							<div class="lesson-main">
								{#if hasSegments}
									<a class="lesson-title" href={lessonHref(lesson.id)}
										><LocalizedText english={lesson.lessonName} translation={lt?.lessonName} language={titleLang} /></a
									>
								{:else}
									<span class="lesson-title"
										><LocalizedText english={lesson.lessonName} translation={lt?.lessonName} language={titleLang} /></span
									>
								{/if}
								<NameLengthFlag text={titleLang === 'en' ? lesson.lessonName : lt?.lessonName} />
								{#if lesson.description}<div class="desc">
										<LocalizedText english={lesson.description} translation={lt?.description} language={titleLang} />
									</div>{/if}
								<TranslationStatus
									language={titleLang}
									english={lesson.description ? `${lesson.lessonName} — ${lesson.description}` : lesson.lessonName}
									translated={!!lt}
									stale={lt?.stale}
									review={lt?.review}
									missingLabel="Not translated yet"
									onedit={() => edit(`lesson:${lesson.id}`)}
									onsuggest={(sug) => edit(`lesson:${lesson.id}`, sug)}
								/>
								{#if editing === `lesson:${lesson.id}` && lt}
									<CorrectionForm
										language={titleLang}
										fields={[
											{ key: 'lessonName', label: 'Lesson name', english: lesson.lessonName, value: prefill?.lessonName ?? lt.lessonName, current: lt.lessonName, maxChars: TILE_NAME_MAX_CHARS },
											...(lesson.description && lt.description !== null
												? [{ key: 'description', label: 'Description', english: lesson.description, value: prefill?.description ?? lt.description, current: lt.description, multiline: true }]
												: [])
										]}
										onsave={(v) => saveCorrection({ lessons: [{ lessonId: lesson.id, ...v }] })}
										oncancel={() => edit(null)}
									/>
								{/if}
							</div>
							<span class="stage {STAGE_CLASS[stage]}">
								{lessonStageLabel(stage, lesson.segmentCount)}{#if stage === 'stale'}<br /><span class="stale">{STALE_SPLIT_LABEL}</span>{/if}
							</span>
							<LanguageChips coverage={lesson.localization} segmentCount={lesson.segmentCount} />
							<div class="lesson-action">
								{#if stage === 'split'}
									<button
										type="button"
										class="btn btn-sm"
										disabled={busy}
										onclick={() => (requestFor = { lesson, number })}>Translate</button
									>
								{:else if stage === 'stale'}
									<button type="button" class="btn btn-sm" disabled={busy} onclick={() => (resplitFor = lesson)}>Re-split…</button>
								{:else if stage === 'not-split'}
									<button type="button" class="btn btn-sm" disabled={busy} onclick={() => split(lesson)}>Split</button>
								{/if}
							</div>
						</div>
					{:else}
						<p class="none">No lessons in this section.</p>
					{/each}
				</details>
			{:else}
				<div class="card none">This course has no sections yet.</div>
			{/each}
		</div>
	</div>
</details>

<details class="block" id="section-requests" bind:open={opened.requests}>
	<summary><h2>Jobs: split, translate, audio</h2><span class="block-meta">every option, job history, audits</span></summary>
	<div class="block-body">
		{#key jobsKey}
			<CourseJobsPanel courseId={course.id} boxFolderId={course.boxFolderId} readiness={course.readiness} onfinished={() => invalidateAll()} />
		{/key}
	</div>
</details>

<details class="block" id="section-names" bind:open={opened.names}>
	<summary><h2>Names &amp; descriptions</h2><span class="block-meta">course, section and lesson titles per language</span></summary>
	<div class="block-body narrow">
		<div class="card panel">
			<h2>Course scaffolding</h2>
			<p class="panel-note">
				Course name, section titles, lesson names and descriptions. DeepL translates (with the glossary); Claude then
				flags anything clearly wrong. Translate these before the scripts.
			</p>
			<ul class="title-rows">
				{#each TARGET_LANGUAGES as lang (lang.code)}
					{@const stats = scaffoldingStats(lang.code)}
					<li>
						<div class="title-row-head">
							<span><span class="mono">{lang.label}</span> {stats.done} / {titleTotal}</span>
							{#if stats.flagged > 0}
								<a class="flag-count" href="?lang={lang.code}&flagged=1" data-sveltekit-noscroll>{stats.flagged} flagged</a>
							{/if}
							{#if stats.tooLong > 0}
								<a
									class="flag-count"
									href="?lang={lang.code}&long=1"
									title="Names longer than {TILE_NAME_MAX_CHARS} characters shrink the font on the website tile"
									data-sveltekit-noscroll>{stats.tooLong} over {TILE_NAME_MAX_CHARS} chars</a
								>
							{/if}
						</div>
						<div class="title-row-actions">
							<button
								type="button"
								class="btn btn-sm"
								disabled={busy || stats.done === titleTotal}
								onclick={() => translateScaffolding(lang.code, 'missing')}>Translate missing</button
							>
							<button type="button" class="btn btn-sm" disabled={busy || stats.done === 0} onclick={() => (confirmAll = lang.code)}
								>Re-translate all</button
							>
							{#if stats.flagged > 0}
								<button
									type="button"
									class="btn btn-sm"
									disabled={busy}
									title="Claude looks at the {stats.flagged} flagged item(s) again; each is retried once with DeepL using Claude's instruction, and the retry is suggested if Claude passes it (else Claude's own fix). Nothing is changed until you use a suggestion. A flag Claude no longer stands by is cleared."
									onclick={() => translateScaffolding(lang.code, 'flagged')}>Re-check flags</button
								>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		</div>
	</div>
</details>

<details class="block" id="section-quiz" bind:open={opened.quiz}>
	<summary><h2>Quiz</h2><span class="block-meta">from the monday.com board</span></summary>
	<div class="block-body">
		<!-- Quiz module (detachable): remove this line and src/lib/modules/quiz to take it out. -->
		<QuizTranslationPanel courseId={course.id} boxFolderId={course.boxFolderId} mondayBoardId={course.mondayBoardId} languages={course.translations.map((t) => t.language)} />
	</div>
</details>

<details class="block" id="section-usage" bind:open={opened.usage}>
	<summary><h2>Usage &amp; details</h2><span class="block-meta">characters, audio coverage, course details</span></summary>
	<div class="block-body cols">
		<CourseCharactersPanel courseId={course.id} />
		<div class="card panel">
			<h2>Audio ready</h2>
			<div class="coverage">
				{#each AUDIO_LANGUAGES as lang (lang.code)}
					<CoverageBar
						label="{lang.label} {lang.name}"
						percent={audioPercent(course.coverage, lang.code, course.segmentCount)}
						detail={coverageDetail(lang.code)}
					/>
				{/each}
			</div>
		</div>
		<div class="card panel">
			<h2>Course details</h2>
			<dl>
				<dt>Code</dt><dd class="mono">{course.id}</dd>
				<dt>Status</dt><dd>{course.status}</dd>
				<dt>Updated</dt><dd>{dateFormat.format(new Date(course.updatedAt))}</dd>
			</dl>
		</div>
	</div>
</details>
</fieldset>

<ConfirmDialog
	open={confirmAll !== null}
	title="Re-translate all scaffolding in {confirmAll?.toUpperCase()}?"
	message="Every course, section and lesson title and description in this language is sent to DeepL again and re-checked by Claude. Current translations are replaced — except hand corrections, which are kept."
	confirmLabel="Re-translate all"
	onconfirm={() => confirmAll && translateScaffolding(confirmAll, 'all')}
	onclose={() => (confirmAll = null)}
/>

<ConfirmDialog
	open={resplitFor !== null}
	title="Re-split {resplitFor?.lessonName}?"
	message={`The script changed after this lesson was split. Re-splitting rebuilds its segments from the current script and deletes ${resplitFor?.resplitLoss ? describeLoss(resplitFor.resplitLoss) : 'its translations and audio'}, in every language — they have to be translated and voiced again (DeepL and ElevenLabs cost).`}
	confirmLabel="Re-split and delete"
	onconfirm={() => resplitFor && split(resplitFor, true)}
	onclose={() => (resplitFor = null)}
/>

<RequestDialog
	open={requestFor !== null}
	scopeLabel={requestFor
		? `Lesson ${requestFor.number} ${requestFor.lesson.lessonName} · ${requestFor.lesson.segmentCount} segments`
		: ''}
	initialLanguages={[DEFAULT_LANGUAGE]}
	languageHint={(code) =>
		requestFor ? `${audioPercent(requestFor.lesson.localization, code, requestFor.lesson.segmentCount)}% audio ready` : ''}
	onsubmit={submitRequest}
	onclose={() => (requestFor = null)}
/>

<style>
	.lock {
		border: 0;
		margin: 0;
		padding: 0;
		min-width: 0;
	}
	.title-langs {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		margin: 0 0 16px;
		font-size: 13px;
		color: var(--color-text-muted);
	}
	.title-langs span {
		margin-right: 6px;
	}
	.title-langs .export {
		margin-left: auto;
	}
	.title-langs a {
		font-family: var(--font-mono);
		padding: 4px 8px;
		border-radius: var(--radius-sm);
		color: var(--color-text-secondary);
		text-decoration: none;
	}
	.title-langs a[aria-current='page'] {
		background: var(--color-accent-soft);
		color: var(--color-accent-text);
		font-weight: 600;
	}
	.panel-note {
		margin: -8px 0 12px;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.title-rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.title-rows li {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-bottom: 10px;
		border-bottom: 1px solid var(--color-border-subtle);
	}
	.title-rows li:last-child {
		border-bottom: 0;
		padding-bottom: 0;
	}
	.title-row-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.title-row-actions {
		display: flex;
		gap: 6px;
	}
	.flag-count {
		font-size: 12px;
		font-weight: 600;
		color: var(--color-danger-text);
	}
	.filter-note {
		margin: 0;
		padding: 10px 14px;
		border-radius: var(--radius);
		background: var(--color-danger-bg);
		color: var(--color-danger-text);
		font-size: 13px;
	}
	.heading {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		flex-wrap: wrap;
		gap: 16px 24px;
		margin-bottom: 24px;
	}
	.title-row {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}
	.course-desc {
		margin: 6px 0 0;
		max-width: 70ch;
		color: var(--color-text-secondary);
	}
	.meta {
		margin: 6px 0 0;
		color: var(--color-text-muted);
	}
	.course-action {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		max-width: 280px;
	}
	.pipeline {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
		gap: 16px;
		align-items: start;
		margin-bottom: 20px;
	}
	.block {
		margin-bottom: 12px;
		border-top: 1px solid var(--color-border);
	}
	.block > summary {
		padding: 12px 4px;
		min-height: 44px;
		flex-wrap: wrap;
	}
	.block > summary:hover {
		background: transparent;
	}
	.block > summary h2 {
		margin: 0;
		font-size: 16px;
		font-weight: 600;
	}
	.block-meta {
		font-size: 13px;
		color: var(--color-text-muted);
	}
	.block-body {
		padding: 4px 0 16px;
	}
	.block-body.narrow {
		max-width: 520px;
	}
	.block-body.cols {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
		gap: 16px;
		align-items: start;
	}
	.sections {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.section {
		overflow: hidden;
	}
	summary {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 16px 20px;
		cursor: pointer;
		list-style-position: inside;
	}
	summary:hover {
		background: var(--color-surface-muted);
	}
	.idx {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.section-title {
		font-weight: 600;
		font-size: 15px;
	}
	.section-meta {
		margin-left: auto;
		color: var(--color-text-muted);
		font-size: 13px;
	}
	.lesson {
		display: grid;
		grid-template-columns: 44px minmax(0, 1fr) 150px 190px 84px;
		gap: 16px;
		align-items: center;
		padding: 14px 20px;
		border-top: 1px solid var(--color-border-subtle);
	}
	.num {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.lesson-title {
		font-weight: 600;
		color: var(--color-text);
	}
	a.lesson-title {
		text-decoration: none;
	}
	a.lesson-title:hover {
		color: var(--color-accent);
		text-decoration: underline;
	}
	.section-edit {
		padding: 0 16px 8px;
	}
	.empty-flagged {
		padding: 16px;
		margin: 0;
	}
	.desc {
		color: var(--color-text-muted);
		font-size: 13px;
	}
	.stage {
		font-size: 12px;
		font-weight: 500;
	}
	.stage.parsed {
		color: var(--color-text-secondary);
	}
	.stage.unparsed {
		color: var(--color-draft-text);
	}
	.stage.noscript {
		color: var(--color-danger-text);
	}
	.stale {
		color: var(--color-draft-text);
	}
	.lesson-action {
		display: flex;
		justify-content: flex-end;
	}
	.panel {
		padding: 20px;
	}
	.panel h2 {
		margin: 0 0 16px;
		font-size: 15px;
		font-weight: 600;
	}
	.coverage {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	dl {
		margin: 0;
		display: grid;
		grid-template-columns: 90px minmax(0, 1fr);
		row-gap: 10px;
		font-size: 13px;
	}
	dt {
		color: var(--color-text-muted);
	}
	dd {
		margin: 0;
	}
	.none {
		padding: 16px 20px;
		color: var(--color-text-muted);
		margin: 0;
	}
	@media (max-width: 1100px) {
		.pipeline {
			grid-template-columns: 1fr;
		}
		.lesson {
			grid-template-columns: 44px minmax(0, 1fr);
		}
		.lesson > :nth-child(n + 3) {
			grid-column: 2;
		}
		.lesson-action {
			justify-content: flex-start;
		}
	}
	.detail-actions {
		display: flex;
		gap: 8px;
		justify-content: flex-end;
		margin-bottom: 10px;
	}
	.no-box {
		color: var(--color-draft-text);
	}
	.link-btn {
		border: 0;
		background: none;
		padding: 0 2px;
		font: inherit;
		font-size: 12px;
		color: var(--color-text-muted);
		text-decoration: underline;
		cursor: pointer;
	}
	.not-ready {
		font-size: 12px;
		color: var(--color-draft-text);
	}
</style>
