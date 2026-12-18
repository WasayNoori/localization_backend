<script lang="ts">
	// Course-level jobs: split the scripts (course-wide), then translate or
	// generate the audio for one language. All async on the backend — start,
	// then poll GET /jobs/:id every few seconds until completed/failed. Jobs
	// still running when the page opens are picked up again. Translate stays
	// disabled until every lesson is split (readiness from GET /courses/:id).
	import { onDestroy, untrack } from 'svelte';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';
	import CourseSplitControls from '$lib/components/course-split-controls.svelte';
	import { translateBlockedReason } from '$lib/localization/split-readiness';
	import type { CourseReadiness } from '$lib/types/catalog';
	import { ApiError } from '$lib/api/api-client';
	import { auditCourseAudio, getJob, listCourseJobs, startCourseAudio, startCourseTranslation, type TextOnly } from '$lib/api/jobs';
	import AudioAuditSummary from '$lib/components/audio-audit-summary.svelte';
	import { listVoiceSettings } from '$lib/api/voice-settings';
	import { SOURCE_LANGUAGE, TARGET_LANGUAGES } from '$lib/config/languages';
	import type { CourseAudioAudit, ProcessingJob } from '$lib/types/jobs';

	interface Props {
		courseId: string;
		boxFolderId: string | null;
		/** Lessons per split status; translation needs every lesson split. */
		readiness: CourseReadiness;
		/** Called when a job finishes, to reload the course's coverage and readiness. */
		onfinished: () => void;
	}
	let { courseId, boxFolderId, readiness, onfinished }: Props = $props();
	const translateBlocked = $derived(translateBlockedReason(readiness));

	const LANGUAGES = [SOURCE_LANGUAGE, ...TARGET_LANGUAGES];
	const POLL_MS = 2500;
	const nameOf = (code: string | null) => LANGUAGES.find((l) => l.code === code)?.name ?? code ?? '';

	// Ticked languages; until changed, English + every target with a voice in Settings — the languages actually being produced.
	let withVoice = $state<string[] | null>(null);
	let picked = $state<string[] | null>(null);
	const selected = $derived(picked ?? LANGUAGES.map((l) => l.code).filter((c) => withVoice?.includes(c)));
	function toggle(code: string, on: boolean) {
		const next = on ? [...selected, code] : selected.filter((c) => c !== code);
		picked = LANGUAGES.map((l) => l.code).filter((c) => next.includes(c)); // keep English first
		remember();
	}
	/** Languages the selection covers, for audio (English included) and for translation (targets only). */
	const audioCodes = $derived(selected);
	const translateCodes = $derived(audioCodes.filter((c) => c !== SOURCE_LANGUAGE.code));
	let jobs = $state<ProcessingJob[]>([]);
	let busy = $state(false);
	let error = $state<string | null>(null);
	let confirmAudio = $state(false);

	// The panel's choices are remembered per course in this browser, so a reload, coming back from a
	// lesson page or a dev-server reload doesn't quietly go back to "every language". Browser storage
	// can be unavailable — then it just starts from the defaults.
	interface Choices {
		languages: string[] | null;
	}
	const storageKey = (id: string) => `course-requests:${id}`;
	function remember() {
		try {
			localStorage.setItem(storageKey(courseId), JSON.stringify({ languages: picked } satisfies Choices));
		} catch {
			// not available (private window, blocked storage) — nothing to do
		}
	}
	function restore(id: string) {
		let saved: Partial<Choices> | null = null;
		try {
			saved = JSON.parse(localStorage.getItem(storageKey(id)) ?? 'null');
		} catch {
			saved = null;
		}
		picked = Array.isArray(saved?.languages) ? saved.languages.filter((c) => LANGUAGES.some((l) => l.code === c)) : null;
	}
	// Per course: the same panel is reused when navigating from one course to another.
	$effect.pre(() => {
		const id = courseId;
		untrack(() => restore(id));
	});
	let audits = $state<CourseAudioAudit[]>([]);
	let auditing = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	const active = (j: ProcessingJob) => j.status === 'pending' || j.status === 'running';
	// One entry per kind + language: its newest job (jobs arrive newest first). A rerun replaces the
	// failed attempt it continues, so old failures don't linger once they're being dealt with.
	const shown = $derived.by(() => {
		const seen = new Set<string>();
		return jobs.filter((j) => {
			const key = `${j.type}:${j.targetLanguage}:${textOnly(j)}`;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		});
	});
	/** Which text file a generate job writes instead of audio, or null for an audio job. */
	function textOnly(j: ProcessingJob): TextOnly | null {
		if (j.type !== 'generate') return null;
		if (j.progress.options?.segmentsOnly === 'true') return 'segments';
		if (j.progress.options?.scriptOnly === 'true') return 'script';
		return null;
	}
	const TEXT_FILE: Record<TextOnly, string> = { segments: 'Segment lists', script: 'Full scripts' };
	const isJobStarted = (b: unknown): b is { job: ProcessingJob } => typeof b === 'object' && b !== null && 'job' in b;
	const isRunning = (type: string, code: string) => jobs.some((j) => active(j) && j.type === type && j.targetLanguage === code);
	/** True when every selected language already has this kind of job running. */
	const runningFor = (type: string, codes: string[]) => codes.length > 0 && codes.every((c) => isRunning(type, c));
	const splitRunning = $derived(jobs.some((j) => active(j) && j.type === 'parse'));
	/** Follow a job started elsewhere on the panel (the split controls). */
	function track(job: ProcessingJob) {
		jobs = [job, ...jobs.filter((j) => j.id !== job.id)];
		schedulePoll();
	}

	async function refresh() {
		try {
			// Course split, translation and audio only — other modules (e.g. quiz) show their own jobs.
			jobs = (await listCourseJobs(courseId)).filter((j) => j.type === 'parse' || j.type === 'translate' || j.type === 'generate');
		} catch (err) {
			error = `Couldn't load jobs: ${err instanceof Error ? err.message : err}`;
		}
		schedulePoll();
	}

	function schedulePoll() {
		clearTimeout(timer);
		if (jobs.some(active)) timer = setTimeout(poll, POLL_MS);
	}

	async function poll() {
		const running = jobs.filter(active);
		const updated = await Promise.all(running.map((j) => getJob(j.id).catch(() => j)));
		let finished = false;
		jobs = jobs.map((j) => {
			const u = updated.find((x) => x.id === j.id);
			if (u && active(j) && !active(u)) finished = true;
			return u ?? j;
		});
		if (finished) onfinished();
		schedulePoll();
	}

	async function start(kind: 'translate' | 'generate', options: { textOnly?: TextOnly } = {}) {
		busy = true;
		error = null;
		confirmAudio = false;
		// One job per language; a language already running is skipped, and one failing doesn't stop the others.
		const codes = (kind === 'translate' ? translateCodes : audioCodes).filter((c) => !isRunning(kind, c));
		const errors: string[] = [];
		for (const code of codes) {
			try {
				const { job } = kind === 'translate' ? await startCourseTranslation(courseId, code) : await startCourseAudio(courseId, code, options);
				jobs = [job, ...jobs.filter((j) => j.id !== job.id)];
			} catch (err) {
				// 409: this course + language already has an active job (any generate kind) — follow that one instead.
				if (err instanceof ApiError && err.status === 409 && isJobStarted(err.body)) {
					const job = err.body.job;
					jobs = [job, ...jobs.filter((j) => j.id !== job.id)];
				} else errors.push(`${nameOf(code)}: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		if (errors.length) {
			error = errors.join(' · ');
			await refresh(); // a 409 means one is already running — show it
		} else schedulePoll();
		busy = false;
	}

	/** On-demand audit of the selected language(s) — one at a time, it reads Box. */
	async function runAudit() {
		auditing = true;
		error = null;
		audits = [];
		const errors: string[] = [];
		for (const code of audioCodes) {
			try {
				audits = [...audits, await auditCourseAudio(courseId, code)];
			} catch (err) {
				errors.push(`${nameOf(code)}: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		if (errors.length) error = `Audit: ${errors.join(' · ')}`;
		auditing = false;
	}

	untrack(() => void refresh());
	untrack(() =>
		void listVoiceSettings()
			.then((v) => (withVoice = v.map((x) => x.targetLanguage)))
			.catch((err) => {
				withVoice = [];
				error = `Couldn't load voice settings: ${err instanceof Error ? err.message : err}`;
			})
	);
	onDestroy(() => clearTimeout(timer));

	const fmt = new Intl.NumberFormat();
	function summary(j: ProcessingJob): string {
		const p = j.progress;
		const done = p.succeeded.length + p.failed.length + (p.skipped?.length ?? 0);
		const parts = [`${done}/${p.total} lessons`];
		if (j.type === 'parse' && p.stats) {
			if (p.stats.proofread) parts.push(`${p.stats.proofread} scripts checked`, `${p.stats.fixesApplied ?? 0} typos fixed`);
			parts.push(`${p.stats.split ?? 0} split`);
			if (p.stats.resplit) parts.push(`${p.stats.resplit} re-split`);
		}
		const text = textOnly(j);
		if (text === 'segments') {
			parts.push(`${p.stats?.segmentFiles ?? 0} Segments.txt written`);
		} else if (text === 'script') {
			parts.push(`${p.stats?.scriptFiles ?? 0} Script.txt written`);
		} else if (j.type === 'generate' && p.stats) {
			parts.push(`${fmt.format(p.stats.clips ?? 0)} clips`, `${fmt.format(p.stats.characters ?? 0)} characters`);
			if (p.stats.segmentFiles) parts.push(`${p.stats.segmentFiles} segment files`);
		}
		if (p.failed.length) parts.push(`${p.failed.length} failed`);
		const skipped = (p.skipped ?? []).filter((s) => !/^(already translated|audio complete|already split)$/.test(s.reason)).length;
		if (skipped) parts.push(`${skipped} skipped`);
		return parts.join(' · ');
	}
	const audioLabel = $derived(audioCodes.map(nameOf).join(', '));
	const STATUS_LABEL: Record<string, string> = { pending: 'Queued', running: 'Running', completed: 'Completed', failed: 'Failed' };
</script>

<section class="card panel" aria-labelledby="jobs-title">
	<h2 id="jobs-title">Course requests</h2>
	<CourseSplitControls {courseId} {readiness} running={splitRunning} onstarted={track} />
	<div class="controls">
		<fieldset class="langs">
			<legend>Languages</legend>
			{#each LANGUAGES as l (l.code)}
				<label class="lang" title={l.name}>
					<input type="checkbox" checked={selected.includes(l.code)} onchange={(e) => toggle(l.code, e.currentTarget.checked)} />
					{l.label}
				</label>
			{/each}
		</fieldset>
		<button
			type="button"
			class="btn btn-sm"
			title={translateBlocked ?? undefined}
			disabled={busy || !!translateBlocked || splitRunning || !translateCodes.length || runningFor('translate', translateCodes)}
			onclick={() => start('translate')}
		>
			Translate outline + scripts
		</button>
		<button type="button" class="btn btn-primary btn-sm" disabled={busy || !boxFolderId || !audioCodes.length || runningFor('generate', audioCodes)} onclick={() => (confirmAudio = true)}>
			Generate audio
		</button>
		<button
			type="button"
			class="btn btn-sm"
			title="Saves each lesson's segment list (“<Language> Segments.txt”: one numbered line per segment, matching the clip numbers) in its Box folder. No audio is generated and there's no ElevenLabs cost — use it to refresh the text files after editing translations. Audio runs write it too."
			disabled={busy || !boxFolderId || !audioCodes.length || runningFor('generate', audioCodes)}
			onclick={() => start('generate', { textOnly: 'segments' })}
		>
			Save segment lists
		</button>
		<button
			type="button"
			class="btn btn-sm"
			title="Saves each lesson's whole translated script as one paragraph (“<Language> Script.txt”) in its Box folder, e.g. for a reviewer or voice talent to read. No audio, no ElevenLabs cost. Lessons not fully translated are skipped."
			disabled={busy || !boxFolderId || !audioCodes.length || runningFor('generate', audioCodes)}
			onclick={() => start('generate', { textOnly: 'script' })}
		>
			Save full scripts
		</button>
		<button type="button" class="btn btn-sm" disabled={auditing || !boxFolderId || !audioCodes.length} onclick={runAudit}>
			{auditing ? 'Auditing…' : 'Audit'}
		</button>
	</div>
	{#if translateBlocked}<p class="msg blocked" role="status">Translate: {translateBlocked}.</p>{/if}
	<p class="hint">
		<b>Split scripts</b> comes first: it cuts each lesson's English script into segments or sentences (typo check first, if ticked).
		Lessons already split are left alone ("As split" keeps each re-split lesson's own split; to switch one, use its lesson page). A lesson whose script
		changed after it was split is only re-split when ticked — that deletes its translations and audio, and you see how much before confirming.
		<br /><b>Translate outline + scripts</b> needs every lesson split, and never splits: ① the outline — course name, section titles, lesson names and descriptions ② the scripts. Only what's missing is done,
		so running again continues where a run stopped. For the outline alone (to review it first), use the <b>Course scaffolding</b> panel on this page.
		<br /><b>Generate audio</b> runs on the server — you can close this page and come back. The ticked languages start as English plus
		every language with a voice in Settings; the buttons use the ticked ones (Translate ignores English). Each language does the whole course before the next starts (audio: English first);
		the ones waiting show as Queued. <b>Save segment lists</b> writes each lesson's "&lt;Language&gt; Segments.txt" (one numbered line per segment, matching the clips) to Box without generating audio;
		<b>Save full scripts</b> writes each lesson's whole script as one paragraph (e.g. "Italian Script.txt") next to it — only for lessons fully translated. Neither costs ElevenLabs credits.
		<b>Audit</b> checks every lesson has one clip in Box per segment, its Segments.txt, and nothing out of place — it also runs
		at the end of every audio job.
		{#if !boxFolderId}<span class="warn">Audio needs the course's Box folder — <a href="/courses/{encodeURIComponent(courseId)}/edit">set it</a>.</span>{/if}
	</p>
	{#if error}<p class="msg error" role="alert">{error}</p>{/if}
	{#if audits.length}
		<div class="audits" aria-live="polite">
			{#each audits as a (a.language)}<AudioAuditSummary audit={a} label={nameOf(a.language)} />{/each}
		</div>
	{/if}

	{#if shown.length}
		<ul class="jobs" aria-live="polite">
			{#each shown as j (j.id)}
				<li class="job {j.status}">
					<div class="row">
						<strong>{textOnly(j) ? TEXT_FILE[textOnly(j)!] : j.type === 'generate' ? 'Audio' : j.type === 'translate' ? 'Translation' : j.type === 'parse' ? 'Split' : j.type}{#if j.targetLanguage} · {nameOf(j.targetLanguage)}{/if}</strong>
						<span class="status">{STATUS_LABEL[j.status] ?? j.status}{#if j.status === 'running' && j.progress.phase}{` — ${j.progress.phase}`}{/if}</span>
					</div>
					<div class="bar" aria-hidden="true">
						<span style="width: {j.progress.total ? Math.round(((j.progress.succeeded.length + j.progress.failed.length + (j.progress.skipped?.length ?? 0)) / j.progress.total) * 100) : 0}%"></span>
					</div>
					<p class="line">{summary(j)} · started {new Date(j.createdAt).toLocaleString()}</p>
					{#if j.progress.error}<p class="msg error">{j.progress.error}</p>{/if}
					{#if j.progress.audit}<AudioAuditSummary audit={j.progress.audit} />{/if}
					{#if j.progress.review?.length}
						<details>
							<summary>{j.progress.review.length} typo-check suggestion(s) to review — not applied</summary>
							<ul class="review">
								{#each j.progress.review as r, i (i)}
									<li>
										<span class="mono">{r.lessonId}</span>: “{r.original}” → “{r.corrected}”
										<span class="why">{r.reason}{r.why ? ` (${r.why})` : ''}</span>
									</li>
								{/each}
							</ul>
						</details>
					{/if}
					{#if j.progress.notes?.length}
						<details>
							<summary>{j.progress.notes.length} note(s)</summary>
							<ul>{#each j.progress.notes as n, i (i)}<li>{#if n.lessonId}<span class="mono">{n.lessonId}</span>: {/if}{n.note}</li>{/each}</ul>
						</details>
					{/if}
					{#if j.type === 'parse' && j.progress.skipped?.some((s) => s.reason !== 'already split')}
						{@const notDone = j.progress.skipped.filter((s) => s.reason !== 'already split')}
						<details>
							<summary>{notDone.length} lesson(s) not split</summary>
							<ul>{#each notDone as s (s.lessonId)}<li><span class="mono">{s.lessonId}</span>: {s.reason}</li>{/each}</ul>
						</details>
					{/if}
					{#if textOnly(j) && j.progress.skipped?.length}
						<details>
							<summary>{j.progress.skipped.length} lesson(s) without a {TEXT_FILE[textOnly(j)!]}</summary>
							<ul>{#each j.progress.skipped as s (s.lessonId)}<li><span class="mono">{s.lessonId}</span>: {s.reason}</li>{/each}</ul>
						</details>
					{/if}
					{#if j.progress.failed.length}
						<details>
							<summary>{j.progress.failed.length} lesson(s) failed</summary>
							<ul>{#each j.progress.failed as f (f.lessonId)}<li><span class="mono">{f.lessonId}</span>: {f.error}</li>{/each}</ul>
						</details>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

<ConfirmDialog
	open={confirmAudio}
	title="Generate {audioLabel} audio?"
	message="Every missing {audioLabel} clip is generated with each language's voice settings and saved to the course's Box folder ({boxFolderId}), with each lesson's Segments.txt. Uses ElevenLabs credits — clips that already exist are kept and cost nothing. Each language also checks Box at the start (Segments.txt) and audits it at the end, so even a language with nothing missing takes a couple of minutes."
	confirmLabel="Generate audio"
	onconfirm={() => start('generate')}
	onclose={() => (confirmAudio = false)}
/>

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
	.langs {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin: 0;
		padding: 4px 8px 6px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
	}
	.langs legend {
		font-size: 12px;
		font-weight: 600;
		padding: 0 4px;
	}
	.lang {
		flex-direction: row;
		align-items: center;
		gap: 4px;
		font-size: 13px;
		font-weight: 500;
	}
	.hint {
		margin: 8px 0 0;
		font-size: 12px;
		color: var(--color-text-muted);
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
	.bar {
		height: 6px;
		margin: 6px 0 4px;
		border-radius: 3px;
		background: var(--color-border);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--color-accent-text);
	}
	.job.failed .bar span {
		background: var(--color-danger-text);
	}
	.line {
		margin: 0;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	details {
		font-size: 12px;
		margin-top: 4px;
	}
	.check {
		flex-direction: row;
		align-items: center;
		gap: 6px;
		font-weight: 400;
		font-size: 13px;
		padding-bottom: 6px;
	}
	.audits {
		margin-top: 10px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.review li {
		margin-bottom: 4px;
	}
	.why {
		display: block;
		color: var(--color-text-muted);
	}
</style>
