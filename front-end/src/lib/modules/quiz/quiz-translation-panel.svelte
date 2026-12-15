<script lang="ts">
	// Quiz module (detachable): translate the course's quiz questions — read from its Monday board — into one or
	// all languages. Each language is a course job (type "quiz") that writes
	// <LANG>/Quiz Questions/<courseId> Quiz Questions <LANG>.xlsx to the course's Box folder.
	import { onDestroy, untrack } from 'svelte';
	import { getJob, listCourseJobs } from '$lib/api/jobs';
	import { TARGET_LANGUAGES } from '$lib/config/languages';
	import type { ProcessingJob } from '$lib/types/jobs';
	import { getQuizSource, startQuizTranslation } from './api';
	import type { QuizSourceSummary } from './types';

	interface Props {
		courseId: string;
		boxFolderId: string | null;
		mondayBoardId: string | null;
		/** Languages the course is translated into — "All languages" covers these. */
		languages: string[];
	}
	let { courseId, boxFolderId, mondayBoardId, languages }: Props = $props();

	const QUIZ = 'quiz';
	const POLL_MS = 2500;
	const ALL = 'all';
	const nameOf = (code: string | null) => TARGET_LANGUAGES.find((l) => l.code === code)?.name ?? code ?? '';
	const allCodes = $derived(TARGET_LANGUAGES.map((l) => l.code).filter((c) => languages.includes(c)));

	let language = $state(ALL);
	let review = $state(true);
	let jobs = $state<ProcessingJob[]>([]);
	let summary = $state<QuizSourceSummary | null>(null);
	let checking = $state(false);
	let busy = $state(false);
	let error = $state<string | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;

	const codes = $derived(language === ALL ? allCodes : [language]);
	const active = (j: ProcessingJob) => j.status === 'pending' || j.status === 'running';
	const isQuiz = (j: ProcessingJob) => (j.type as string) === QUIZ;
	// Newest quiz job per language.
	const shown = $derived.by(() => {
		const seen = new Set<string>();
		return jobs.filter((j) => (seen.has(j.targetLanguage ?? '') ? false : (seen.add(j.targetLanguage ?? ''), true)));
	});
	const ready = $derived(!!mondayBoardId && !!boxFolderId);

	async function refresh() {
		try {
			jobs = (await listCourseJobs(courseId)).filter(isQuiz);
		} catch (err) {
			error = `Couldn't load quiz jobs: ${err instanceof Error ? err.message : err}`;
		}
		schedulePoll();
	}
	function schedulePoll() {
		clearTimeout(timer);
		if (jobs.some(active)) timer = setTimeout(poll, POLL_MS);
	}
	async function poll() {
		const updated = await Promise.all(jobs.filter(active).map((j) => getJob(j.id).catch(() => j)));
		jobs = jobs.map((j) => updated.find((u) => u.id === j.id) ?? j);
		schedulePoll();
	}

	async function check() {
		checking = true;
		error = null;
		try {
			summary = await getQuizSource(courseId);
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			checking = false;
		}
	}

	async function start() {
		busy = true;
		error = null;
		const errors: string[] = [];
		for (const code of codes.filter((c) => !jobs.some((j) => active(j) && j.targetLanguage === c))) {
			try {
				const { job } = await startQuizTranslation(courseId, code, { review });
				jobs = [job, ...jobs.filter((j) => j.id !== job.id)];
			} catch (err) {
				errors.push(`${nameOf(code)}: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		if (errors.length) {
			error = errors.join(' · ');
			await refresh();
		} else schedulePoll();
		busy = false;
	}

	untrack(() => void refresh());
	onDestroy(() => clearTimeout(timer));

	const STATUS_LABEL: Record<string, string> = { pending: 'Queued', running: 'Running', completed: 'Completed', failed: 'Failed' };
	function line(j: ProcessingJob): string {
		const p = j.progress;
		const s = p.stats ?? {};
		if (j.status === 'completed') return `${s.questions ?? 0} questions · ${s.characters ?? 0} characters · ${s.flagged ?? 0} flagged`;
		return `${p.succeeded.length}/${p.total || '?'} questions`;
	}
</script>

<section class="card panel" aria-labelledby="quiz-title">
	<h2 id="quiz-title">Quiz questions</h2>
	{#if !ready}
		<p class="hint warn">
			Needs the course's {!mondayBoardId ? 'Monday board' : ''}{!mondayBoardId && !boxFolderId ? ' and ' : ''}{!boxFolderId ? 'Box folder' : ''} —
			<a href="/courses/{encodeURIComponent(courseId)}/edit">set it</a>.
		</p>
	{/if}
	<div class="controls">
		<label>
			<span>Language</span>
			<select bind:value={language}>
				<option value={ALL}>All languages ({allCodes.map((c) => c.toUpperCase()).join(', ') || 'none translated yet'})</option>
				{#each TARGET_LANGUAGES as l (l.code)}<option value={l.code}>{l.label} · {l.name}</option>{/each}
			</select>
		</label>
		<label class="check"><input type="checkbox" bind:checked={review} /> Claude check</label>
		<button type="button" class="btn btn-sm" disabled={checking || !mondayBoardId} onclick={check}>{checking ? 'Reading board…' : 'Check Monday board'}</button>
		<button type="button" class="btn btn-sm btn-primary" disabled={busy || !ready || !codes.length} onclick={start}>Translate quiz</button>
	</div>
	<p class="hint">
		Reads every question in the board's <b>Quiz Questions</b> group, translates question and answers together (glossary,
		formality; TRUE/FALSE fixed words) and writes <span class="mono">&lt;LANG&gt;/Quiz Questions/{courseId} Quiz Questions &lt;LANG&gt;.xlsx</span>
		to the course's Box folder, replacing the previous file (Box keeps versions). Nothing is stored here — run it again after editing
		questions in Monday.
	</p>
	{#if error}<p class="msg error" role="alert">{error}</p>{/if}

	{#if summary}
		<p class="summary">
			<b>{summary.questions} questions</b> on {summary.source} —
			{Object.entries(summary.byStatus)
				.map(([k, v]) => `${v} ${k}`)
				.join(' · ')}
			{#if summary.lessonsNotInCourse.length}<span class="warn"> · not lessons of this course: {summary.lessonsNotInCourse.join(', ')}</span>{/if}
			{#if summary.withoutQuestionText.length}<span class="warn"> · {summary.withoutQuestionText.length} without question text</span>{/if}
		</p>
	{/if}

	{#if shown.length}
		<ul class="jobs" aria-live="polite">
			{#each shown as j (j.id)}
				<li class="job {j.status}">
					<div class="row">
						<strong>Quiz · {nameOf(j.targetLanguage)}</strong>
						<span class="status">{STATUS_LABEL[j.status] ?? j.status}{#if active(j) && j.progress.phase}{` — ${j.progress.phase}`}{/if}</span>
					</div>
					<p class="line">
						{line(j)} · started {new Date(j.createdAt).toLocaleString()}
						{#if j.progress.options?.fileId}
							· <a href="https://app.box.com/file/{j.progress.options.fileId}" target="_blank" rel="noreferrer">{j.progress.options.file?.split('/').at(-1)}</a>
						{/if}
					</p>
					{#if j.progress.error}<p class="msg error">{j.progress.error}</p>{/if}
					{#if j.progress.notes?.length}
						<details>
							<summary>{j.progress.notes.length} question(s) flagged for review — see the Review Flag column</summary>
							<ul>{#each j.progress.notes as n, i (i)}<li><span class="mono">{n.lessonId}</span>{': '}{n.note}</li>{/each}</ul>
						</details>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.panel {
		padding: 16px;
		margin-bottom: 16px;
	}
	h2 {
		margin: 0 0 10px;
		font-size: 15px;
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: 8px;
	}
	label {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 12px;
		font-weight: 600;
	}
	.check {
		flex-direction: row;
		align-items: center;
		gap: 6px;
		font-weight: 400;
		font-size: 13px;
		padding-bottom: 6px;
	}
	select {
		font: inherit;
		font-size: 14px;
		padding: 5px 8px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
	}
	.hint,
	.summary {
		margin: 8px 0 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.summary {
		color: inherit;
	}
	.warn {
		color: var(--color-draft-text);
	}
	.msg {
		margin: 6px 0 0;
		font-size: 13px;
	}
	.msg.error {
		color: var(--color-danger-text);
	}
	.jobs {
		list-style: none;
		margin: 12px 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.job {
		border-top: 1px solid var(--color-border);
		padding-top: 8px;
	}
	.row {
		display: flex;
		justify-content: space-between;
		font-size: 13px;
	}
	.status {
		font-size: 12px;
		font-weight: 600;
	}
	.job.completed .status {
		color: var(--color-released-text);
	}
	.job.failed .status {
		color: var(--color-danger-text);
	}
	.job.running .status,
	.job.pending .status {
		color: var(--color-accent-text);
	}
	.line {
		margin: 2px 0 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	details {
		font-size: 12px;
		margin-top: 4px;
	}
</style>
