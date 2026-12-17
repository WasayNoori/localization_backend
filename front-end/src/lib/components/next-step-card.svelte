<script lang="ts">
	// The one recommended action for the course (pipeline.ts decides which).
	// Translate and Generate audio take a set of languages: missing work is
	// pre-ticked, languages already running are disabled, and the jobs queue one
	// after another on the backend's per-course queue.
	import { untrack } from 'svelte';
	import { ApiError } from '$lib/api/api-client';
	import { auditCourseAudio, startCourseAudio, startCourseTranslation } from '$lib/api/jobs';
	import AudioAuditSummary from '$lib/components/audio-audit-summary.svelte';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';
	import CourseSplitControls from '$lib/components/course-split-controls.svelte';
	import StatusChip from '$lib/components/status-chip.svelte';
	import { AUDIO_LANGUAGES, SOURCE_LANGUAGE, TARGET_LANGUAGES } from '$lib/config/languages';
	import { isTranslated, isVoiced, languageChip, type CourseFacts, type CourseSection, type NextStep } from '$lib/localization/pipeline';
	import { translateBlockedReason } from '$lib/localization/split-readiness';
	import type { CourseAudioAudit, ProcessingJob } from '$lib/types/jobs';
	import type { LanguageVoiceSettings } from '$lib/types/voice-settings';

	interface Props {
		courseId: string;
		facts: CourseFacts;
		next: NextStep;
		/** The course's jobs, newest first. */
		jobs: ProcessingJob[];
		/** null while loading. */
		voices: LanguageVoiceSettings[] | null;
		voiceNames: Record<string, string>;
		/** Jobs were started (or found running): reload the page data and the jobs panel. */
		onstarted: () => void;
		onopen: (section: CourseSection) => void;
	}
	let { courseId, facts, next, jobs, voices, voiceNames, onstarted, onopen }: Props = $props();

	const enc = encodeURIComponent;
	const isActive = (j: ProcessingJob) => j.status === 'pending' || j.status === 'running';
	const running = (type: string, code: string) => jobs.some((j) => isActive(j) && j.type === type && j.targetLanguage === code);
	const splitRunning = $derived(jobs.some((j) => isActive(j) && j.type === 'parse'));
	const voiceOf = (code: string) => voices?.find((v) => v.targetLanguage === code);
	const voiceLabel = (code: string) => {
		const v = voiceOf(code);
		return v ? (voiceNames[v.voiceId] ?? v.voiceId) : 'No voice';
	};

	const kind = $derived(next.action === 'translate' ? 'translate' : next.action === 'audio' ? 'generate' : null);
	const choices = $derived(kind === 'translate' ? TARGET_LANGUAGES : AUDIO_LANGUAGES);
	/** Why a language can't be picked for this action; null = it can. */
	function blocked(code: string): string | null {
		if (!kind) return null;
		if (running(kind, code)) return 'running';
		if (kind === 'generate' && voices && !voiceOf(code)) return 'no voice in Settings';
		return null;
	}
	const missingWork = (code: string) => (kind === 'translate' ? !isTranslated(facts, code) : !isVoiced(facts, code));

	let picked = $state<string[]>([]);
	// Re-pick whenever the action or the facts change: languages still missing work, not running, in production.
	$effect(() => {
		const k = kind;
		const list = choices;
		void facts;
		void jobs;
		void voices;
		untrack(() => {
			picked = k ? list.map((l) => l.code).filter((c) => facts.production.includes(c) && missingWork(c) && !blocked(c)) : [];
		});
	});
	function toggle(code: string, on: boolean) {
		picked = choices.map((l) => l.code).filter((c) => (c === code ? on : picked.includes(c)));
	}

	let busy = $state(false);
	let error = $state<string | null>(null);
	let confirmAudio = $state(false);
	const isJobStarted = (b: unknown): b is { job: ProcessingJob } => typeof b === 'object' && b !== null && 'job' in b;
	const nameOf = (code: string) => AUDIO_LANGUAGES.find((l) => l.code === code)?.name ?? code;

	async function start() {
		if (!kind) return;
		confirmAudio = false;
		busy = true;
		error = null;
		const errors: string[] = [];
		for (const code of picked.filter((c) => !blocked(c))) {
			try {
				if (kind === 'translate') await startCourseTranslation(courseId, code);
				else await startCourseAudio(courseId, code);
			} catch (err) {
				// 409: one is already active for this language — the jobs panel shows it.
				if (!(err instanceof ApiError && err.status === 409 && isJobStarted(err.body)))
					errors.push(`${nameOf(code)}: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		if (errors.length) error = errors.join(' · ');
		busy = false;
		onstarted();
	}

	let audits = $state<CourseAudioAudit[]>([]);
	async function runAudit() {
		busy = true;
		error = null;
		audits = [];
		const errors: string[] = [];
		for (const code of facts.production) {
			try {
				audits = [...audits, await auditCourseAudio(courseId, code)];
			} catch (err) {
				errors.push(`${nameOf(code)}: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		if (errors.length) error = `Audit: ${errors.join(' · ')}`;
		busy = false;
	}

	const translateBlocked = $derived(translateBlockedReason(facts.readiness));
	const actionLabel = $derived(
		`${kind === 'translate' ? 'Translate' : 'Generate audio'} · ${picked.length} ${picked.length === 1 ? 'language' : 'languages'}`
	);
</script>

<section class="card next" aria-labelledby="next-title">
	<p class="eyebrow">Next step</p>
	<h2 id="next-title">{next.title}</h2>
	<p class="detail">{next.detail}</p>

	{#if next.action === 'import'}
		<div class="actions">
			{#if facts.mondayBoardId}<a class="btn btn-primary tap" href="/courses/import?courseId={enc(courseId)}&mode=monday">From monday.com</a>{/if}
			<a class="btn tap" class:btn-primary={!facts.mondayBoardId} href="/courses/import?courseId={enc(courseId)}">Upload JSON</a>
		</div>
	{:else if next.action === 'box-folder'}
		<div class="actions"><a class="btn btn-primary tap" href="/courses/{enc(courseId)}/edit">Set the Box folder</a></div>
	{:else if next.action === 'upload'}
		<div class="actions"><a class="btn btn-primary tap" href="/courses/import?courseId={enc(courseId)}&mode=files">Upload scripts</a></div>
	{:else if next.action === 'split'}
		<CourseSplitControls {courseId} readiness={facts.readiness} running={splitRunning} onstarted={() => onstarted()} />
	{:else if kind}
		<fieldset class="langs">
			<legend>Languages</legend>
			{#each choices as lang (lang.code)}
				{@const why = blocked(lang.code)}
				{@const chip = languageChip(facts, lang.code)}
				<label class="lang" class:disabled={!!why}>
					<input
						type="checkbox"
						checked={picked.includes(lang.code)}
						disabled={!!why || busy}
						onchange={(e) => toggle(lang.code, e.currentTarget.checked)}
					/>
					<span class="code mono">{lang.label}</span>
					<StatusChip label={chip.label} tone={chip.tone} />
					<span class="voice">{voices === null ? '…' : voiceLabel(lang.code)}</span>
					{#if why}<span class="why">({why})</span>{/if}
				</label>
			{/each}
		</fieldset>
		<p class="voices-note">Voices from Settings — <a href="/settings">change</a>. Jobs run one after another.</p>
		{#if kind === 'translate' && translateBlocked}<p class="msg" role="status">{translateBlocked}.</p>{/if}
		<div class="actions">
			<button
				type="button"
				class="btn btn-primary tap"
				disabled={busy || picked.length === 0 || (kind === 'translate' && !!translateBlocked) || (kind === 'generate' && !facts.boxFolderId)}
				onclick={() => (kind === 'generate' ? (confirmAudio = true) : start())}>{busy ? 'Starting…' : actionLabel}</button
			>
		</div>
	{:else if next.action === 'deliverables'}
		<ul class="todo">
			<li>
				<strong>Outline</strong>: translate names and descriptions, review flags, then “Excel to Box” in the title bar.
				<button type="button" class="link tap" onclick={() => onopen('names')}>Names &amp; descriptions</button>
			</li>
			{#if facts.mondayBoardId}
				<li><strong>Quiz</strong>: translate the quiz from the monday.com board. <button type="button" class="link tap" onclick={() => onopen('quiz')}>Quiz</button></li>
			{/if}
			<li><strong>Lesson folders</strong>: copied by the <span class="mono">box:lesson-folders</span> script (not from the console yet).</li>
		</ul>
	{:else if next.action === 'audit'}
		<div class="actions">
			<button type="button" class="btn btn-primary tap" disabled={busy || !facts.boxFolderId} onclick={runAudit}>
				{busy ? 'Auditing…' : `Run audit · ${facts.production.length} languages`}
			</button>
		</div>
		<p class="voices-note">On-demand audits aren't stored; the steps above follow the audit each audio job runs at its end.</p>
		{#if audits.length}
			<div class="audits" aria-live="polite">
				{#each audits as a (a.language)}<AudioAuditSummary audit={a} label={nameOf(a.language)} />{/each}
			</div>
		{/if}
	{/if}
	{#if error}<p class="msg error" role="alert">{error}</p>{/if}
</section>

<ConfirmDialog
	open={confirmAudio}
	title="Generate audio in {picked.length} {picked.length === 1 ? 'language' : 'languages'}?"
	message={`Generates the missing clips for ${picked.map(nameOf).join(', ')} with each language's voice from Settings, into the course's Box folder (ElevenLabs cost). Languages run one after another; English first.`}
	confirmLabel="Generate audio"
	onconfirm={start}
	onclose={() => (confirmAudio = false)}
/>

<style>
	.next {
		padding: 20px;
		border-left: 4px solid var(--color-accent);
	}
	.eyebrow {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--color-accent-text);
	}
	h2 {
		margin: 2px 0 4px;
		font-size: 20px;
		font-weight: 600;
	}
	.detail {
		margin: 0 0 12px;
		color: var(--color-text-secondary);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 8px;
	}
	.langs {
		border: 0;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	legend {
		font-size: 13px;
		font-weight: 600;
		margin-bottom: 4px;
	}
	.lang {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 12px;
		min-height: 44px;
		cursor: pointer;
	}
	.lang input {
		width: 20px;
		height: 20px;
	}
	.lang.disabled {
		cursor: not-allowed;
		color: var(--color-text-muted);
	}
	.code {
		width: 28px;
		font-weight: 600;
	}
	.voice {
		font-size: 13px;
		color: var(--color-text-secondary);
	}
	.why {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.voices-note {
		margin: 6px 0 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.todo {
		margin: 0;
		padding-left: 18px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.link {
		border: 0;
		background: none;
		padding: 0 4px;
		font: inherit;
		color: var(--color-accent);
		text-decoration: underline;
		cursor: pointer;
	}
	.msg {
		margin: 8px 0 0;
		font-size: 13px;
		color: var(--color-draft-text);
	}
	.msg.error {
		color: var(--color-danger-text);
	}
	.audits {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin-top: 12px;
	}
</style>
