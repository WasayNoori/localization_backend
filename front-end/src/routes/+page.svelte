<script lang="ts">
	// Home: what's running and what needs a person (the course list lives under Courses).
	// Running jobs are polled like the course jobs panel (GET /jobs/:id every few
	// seconds); when one finishes the whole dashboard reloads.
	import { invalidateAll } from '$app/navigation';
	import { onDestroy, untrack } from 'svelte';
	import { getTtsUsage } from '$lib/api/dashboard';
	import { getJob } from '$lib/api/jobs';
	import { getTtsOptions, listVoiceSettings } from '$lib/api/voice-settings';
	import NewCourseDialog from '$lib/components/new-course-dialog.svelte';
	import { AUDIO_LANGUAGES, findAudioLanguage } from '$lib/config/languages';
	import { elapsed, jobDetail, jobDone, jobStepLabel } from '$lib/localization/job-labels';
	import { PIPELINE_STEPS } from '$lib/localization/pipeline';
	import type { AttentionItem, DashboardJob, TtsUsage } from '$lib/types/dashboard';
	import type { LanguageVoiceSettings } from '$lib/types/voice-settings';

	let { data } = $props();
	const dashboard = $derived(data.dashboard);
	let newCourse = $state(false);

	const POLL_MS = 2500;
	let running = $state<DashboardJob[]>([]);
	let now = $state(Date.now());
	let timer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const jobs = dashboard.inProgress;
		untrack(() => {
			running = jobs;
			schedulePoll();
		});
	});
	function schedulePoll() {
		clearTimeout(timer);
		if (running.length) timer = setTimeout(poll, POLL_MS);
	}
	async function poll() {
		now = Date.now();
		const updated = await Promise.all(running.map((j) => getJob(j.id).catch(() => null)));
		let finished = false;
		running = running.map((j, i) => {
			const u = updated[i];
			if (!u) return j;
			if (u.status !== 'pending' && u.status !== 'running') finished = true;
			return { ...j, status: u.status, progress: u.progress, updatedAt: u.updatedAt };
		});
		if (finished) await invalidateAll();
		else schedulePoll();
	}
	onDestroy(() => clearTimeout(timer));

	// Voices and ElevenLabs usage load after the page; either failing only hides its own panel.
	let voices = $state<LanguageVoiceSettings[] | null>(null);
	let voiceNames = $state<Record<string, string>>({});
	let usage = $state<TtsUsage | null>(null);
	let usageError = $state<string | null>(null);
	untrack(() => {
		listVoiceSettings()
			.then((v) => (voices = v))
			.catch(() => (voices = []));
		getTtsOptions()
			.then((o) => (voiceNames = Object.fromEntries(o.voices.map((v) => [v.voiceId, v.name]))))
			.catch(() => {});
		getTtsUsage()
			.then((u) => (usage = u))
			.catch((err) => (usageError = err instanceof Error ? err.message : String(err)));
	});

	const courseHref = (id: string) => `/courses/${encodeURIComponent(id)}`;
	const langLabel = (code: string | null) => (code ? (findAudioLanguage(code)?.label ?? code.toUpperCase()) : '');
	const fmt = new Intl.NumberFormat();
	const timeFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

	const ATTENTION: Record<AttentionItem['kind'], { title: string; action: string; href: (a: AttentionItem) => string }> = {
		'failed-job': { title: 'Job failed', action: 'Open course to retry', href: (a) => courseHref(a.courseId) },
		'audit-failed': { title: 'Audit problem', action: 'See audit', href: (a) => courseHref(a.courseId) },
		'stale-lessons': { title: 'Script changed after split', action: 'Re-split', href: (a) => courseHref(a.courseId) },
		'flagged-names': {
			title: 'Flagged translation',
			action: 'Review flags',
			href: (a) => `${courseHref(a.courseId)}?lang=${encodeURIComponent(a.language ?? '')}&flagged=1`
		}
	};
	/** Attention items bundled per course, in the order the backend lists them (one row per course, details on demand). */
	const attentionByCourse = $derived.by(() => {
		const byCourse = new Map<string, { courseId: string; courseName: string; items: AttentionItem[] }>();
		for (const item of dashboard.attention) {
			const entry = byCourse.get(item.courseId) ?? { courseId: item.courseId, courseName: item.courseName, items: [] };
			entry.items.push(item);
			byCourse.set(item.courseId, entry);
		}
		return [...byCourse.values()];
	});
	/** "Flagged translation · FR, ES" — one label per kind, with its languages. */
	function attentionLabels(items: AttentionItem[]): string[] {
		const langs = new Map<AttentionItem['kind'], string[]>();
		for (const i of items) {
			const list = langs.get(i.kind) ?? [];
			if (i.language && !list.includes(langLabel(i.language))) list.push(langLabel(i.language));
			langs.set(i.kind, list);
		}
		return [...langs].map(([kind, l]) => `${ATTENTION[kind].title}${l.length ? ` · ${l.join(', ')}` : ''}`);
	}
	const percent = (j: DashboardJob) => (j.progress.total ? Math.round((jobDone(j.progress) / j.progress.total) * 100) : 0);
</script>

<svelte:head><title>Home · Localization</title></svelte:head>

<div class="heading">
	<h1 class="page-title">Localization</h1>
	<button type="button" class="btn btn-primary tap" onclick={() => (newCourse = true)}>+ New course</button>
</div>

<NewCourseDialog open={newCourse} onclose={() => (newCourse = false)} />

<section class="card how" aria-labelledby="how-title">
	<h2 id="how-title" class="visually-hidden">How it works</h2>
	<ol>
		{#each PIPELINE_STEPS as step, i (step.id)}
			<li>
				<span class="n" aria-hidden="true">{i + 1}</span>
				<span><strong>{step.label}</strong><span class="blurb">{step.blurb}</span></span>
			</li>
		{/each}
	</ol>
</section>

<div class="layout">
	<div class="main">
		<section class="card panel" aria-labelledby="progress-title">
			<h2 id="progress-title">In progress <span class="count">{running.length}</span></h2>
			{#if running.length === 0}
				<p class="none">Nothing running.</p>
			{:else}
				<ul class="jobs">
					{#each running as job (job.id)}
						<li>
							<div class="job-head">
								<a class="tap" href={courseHref(job.courseId)}>{job.courseName ?? job.courseId}</a>
								<span class="step">{jobStepLabel(job.type, job.progress)}{#if job.targetLanguage} · <span class="mono">{langLabel(job.targetLanguage)}</span>{/if}</span>
								<span class="time">{job.status === 'pending' ? 'Queued' : elapsed(job.createdAt, now)}</span>
							</div>
							<div
								class="bar"
								role="progressbar"
								aria-label="{job.courseName ?? job.courseId} {jobStepLabel(job.type, job.progress)} {langLabel(job.targetLanguage)}"
								aria-valuemin="0"
								aria-valuemax="100"
								aria-valuenow={percent(job)}
							>
								<div style:width="{percent(job)}%"></div>
							</div>
							<div class="detail">{jobDetail(job.progress)}</div>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section class="card panel" aria-labelledby="attention-title">
			<h2 id="attention-title">Needs attention <span class="count">{attentionByCourse.length}</span></h2>
			{#if attentionByCourse.length === 0}
				<p class="none">Nothing needs attention.</p>
			{:else}
				<ul class="attention">
					{#each attentionByCourse as course (course.courseId)}
						{@const urgent = course.items.some((i) => i.kind === 'failed-job' || i.kind === 'audit-failed')}
						<li class:urgent>
							<div class="course-head">
								<a class="tap" href={courseHref(course.courseId)}><strong>{course.courseName}</strong></a>
								<span class="labels">{attentionLabels(course.items).join(' · ')}</span>
							</div>
							<details>
								<summary>Details ({course.items.length})</summary>
								<ul class="items">
									{#each course.items as item (`${item.kind}:${item.language}:${item.jobId}`)}
										{@const kind = ATTENTION[item.kind]}
										<li>
											<div>
												<strong>{kind.title}</strong>{#if item.language} · <span class="mono">{langLabel(item.language)}</span>{/if}
												<div class="detail">{item.detail}</div>
											</div>
											<a class="btn btn-sm tap" href={kind.href(item)}>{kind.action}</a>
										</li>
									{/each}
								</ul>
							</details>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	</div>

	<aside>
		<section class="card panel" aria-labelledby="done-title">
			<h2 id="done-title">Recently completed</h2>
			{#if dashboard.recentlyCompleted.length === 0}
				<p class="none">No completed jobs yet.</p>
			{:else}
				<ul class="recent">
					{#each dashboard.recentlyCompleted as job (job.id)}
						<li>
							<a class="tap" href={courseHref(job.courseId)}>{job.courseName ?? job.courseId}</a>
							<span class="muted">
								{jobStepLabel(job.type, job.progress)}{#if job.targetLanguage} · <span class="mono">{langLabel(job.targetLanguage)}</span>{/if}
								· {timeFormat.format(new Date(job.updatedAt))}
							</span>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section class="card panel" aria-labelledby="usage-title">
			<h2 id="usage-title">This month</h2>
			<dl>
				<dt>ElevenLabs</dt>
				<dd>
					{#if usage}
						{fmt.format(usage.used)} / {fmt.format(usage.limit)} characters
						<div
							class="bar"
							role="progressbar"
							aria-label="ElevenLabs characters used"
							aria-valuemin="0"
							aria-valuemax={usage.limit}
							aria-valuenow={usage.used}
						>
							<div style:width="{usage.limit ? Math.min(100, (usage.used / usage.limit) * 100) : 0}%"></div>
						</div>
						{#if usage.resetsAt}<span class="muted small">Resets {timeFormat.format(new Date(usage.resetsAt))}</span>{/if}
					{:else if usageError}
						<span class="muted">Unavailable</span>
					{:else}
						<span class="muted">Loading…</span>
					{/if}
				</dd>
				<dt>DeepL</dt>
				<dd>
					{fmt.format(dashboard.usage.deeplBilledCharactersThisMonth)} characters
					<span class="muted small">billed on segment translations stored this month</span>
				</dd>
			</dl>
		</section>

		<section class="card panel" aria-labelledby="voices-title">
			<h2 id="voices-title">Voices</h2>
			{#if voices === null}
				<p class="none">Loading…</p>
			{:else}
				<dl>
					{#each AUDIO_LANGUAGES as lang (lang.code)}
						{@const v = voices.find((x) => x.targetLanguage === lang.code)}
						<dt class="mono">{lang.label}</dt>
						<dd>{v ? (voiceNames[v.voiceId] ?? v.voiceId) : 'Not set'}</dd>
					{/each}
				</dl>
			{/if}
			<p class="foot"><a class="tap" href="/settings">Change in Settings</a></p>
		</section>
	</aside>
</div>

<style>
	.heading {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 12px;
		margin-bottom: 20px;
	}
	.how {
		padding: 16px 20px;
		margin-bottom: 24px;
	}
	.how ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		gap: 16px;
	}
	.how li {
		display: flex;
		gap: 10px;
		font-size: 13px;
	}
	.n {
		flex: none;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		background: var(--color-accent-soft);
		color: var(--color-accent-text);
		font-weight: 600;
		font-size: 12px;
		display: grid;
		place-items: center;
	}
	.blurb {
		display: block;
		color: var(--color-text-muted);
		font-size: 12px;
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 320px;
		gap: 24px;
		align-items: start;
	}
	.main,
	aside {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
	}
	.panel {
		padding: 20px;
	}
	.panel h2 {
		margin: 0 0 12px;
		font-size: 15px;
		font-weight: 600;
	}
	.count {
		font-weight: 500;
		color: var(--color-text-muted);
	}
	.none {
		margin: 0;
		color: var(--color-text-muted);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.jobs li {
		padding: 10px 0;
		border-top: 1px solid var(--color-border-subtle);
	}
	.jobs li:first-child {
		border-top: 0;
		padding-top: 0;
	}
	.job-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
	}
	.job-head a {
		font-weight: 600;
	}
	.step {
		color: var(--color-text-secondary);
	}
	.time {
		margin-left: auto;
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.bar {
		height: 6px;
		background: var(--color-border-subtle);
		border-radius: 3px;
		overflow: hidden;
		margin: 6px 0 4px;
	}
	.bar > div {
		height: 6px;
		background: var(--color-accent);
	}
	.detail {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.attention > li {
		padding: 10px 0 10px 12px;
		border-top: 1px solid var(--color-border-subtle);
		border-left: 3px solid var(--color-draft-text);
	}
	.attention > li.urgent {
		border-left-color: var(--color-danger-text);
	}
	.course-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 12px;
	}
	.labels {
		font-size: 12px;
		color: var(--color-text-secondary);
	}
	.attention details {
		margin-top: 4px;
		font-size: 12px;
	}
	.attention summary {
		cursor: pointer;
		color: var(--color-accent);
	}
	.items {
		list-style: none;
		margin: 4px 0 0;
		padding: 0;
	}
	.items li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px 16px;
		padding: 6px 0;
		border-top: 1px solid var(--color-border-subtle);
	}
	.muted {
		color: var(--color-text-muted);
	}
	.small {
		font-size: 12px;
	}
	.foot {
		margin: 8px 0 0;
		font-size: 13px;
	}
	.recent li {
		display: flex;
		flex-direction: column;
		padding: 2px 0;
		border-top: 1px solid var(--color-border-subtle);
		font-size: 13px;
	}
	.recent li:first-child {
		border-top: 0;
	}
	.recent .tap {
		min-height: 32px;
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
	@media (max-width: 1100px) {
		.layout {
			grid-template-columns: 1fr;
		}
		.how ol {
			grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		}
	}
</style>
